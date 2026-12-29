import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ConnectorError } from "../connectors/types.js";
import type { Installs } from "../services/installs.js";
import { version } from "../version.js";

export interface AggregatorOptions {
  installs: Installs;
  toolTimeoutMs: number;
  logError: (error: unknown, tool: string) => void;
}

function userTools(installs: Installs, userId: string, signal: AbortSignal) {
  const tools = new Map<string, { meta: Tool; run: (args: unknown) => Promise<CallToolResult> }>();
  for (const { row, connector, slug } of installs.active(userId)) {
    for (const tool of connector.tools(installs.context(row, signal))) {
      const name = `${slug}__${tool.name}`.slice(0, 64);
      tools.set(name, {
        meta: {
          name,
          description: `[${row.displayName}] ${tool.description}`,
          inputSchema: z.toJSONSchema(tool.input, { io: "input" }) as Tool["inputSchema"],
        },
        run: async (args) => {
          const parsed = tool.input.safeParse(args ?? {});
          if (!parsed.success) return failure(`Invalid input:\n${z.prettifyError(parsed.error)}`);
          const result = await tool.handler(parsed.data as never);
          const text = typeof result === "string" ? result : JSON.stringify(result ?? null);
          return { content: [{ type: "text", text }] };
        },
      });
    }
  }
  return tools;
}

function failure(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

export function listToolSummaries(installs: Installs, userId: string) {
  return [...userTools(installs, userId, AbortSignal.timeout(5_000)).values()].map(
    (tool) => tool.meta,
  );
}

export function createMcpServer(userId: string, options: AggregatorOptions): Server {
  const server = new Server(
    { name: "mcpberth", version },
    { capabilities: { tools: { listChanged: true } } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: listToolSummaries(options.installs, userId),
  }));

  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const controller = new AbortController();
    const tool = userTools(options.installs, userId, controller.signal).get(params.name);
    if (!tool) throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${params.name}`);

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<CallToolResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(failure(`Tool timed out after ${options.toolTimeoutMs / 1000}s`));
      }, options.toolTimeoutMs);
    });
    try {
      return await Promise.race([tool.run(params.arguments), timeout]);
    } catch (error) {
      if (error instanceof ConnectorError) return failure(error.message);
      options.logError(error, params.name);
      return failure("The tool failed unexpectedly. Check the mcpberth logs.");
    } finally {
      clearTimeout(timer);
    }
  });

  return server;
}
