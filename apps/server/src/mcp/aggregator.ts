import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import type { ToolOutcome } from "@mcpberth/shared";
import { z } from "zod";
import { ConnectorError, FileResult } from "../connectors/types.js";
import type { Installs } from "../services/installs.js";
import type { Monitoring } from "../services/monitoring.js";
import { version } from "../version.js";

export interface AggregatorOptions {
  installs: Installs;
  monitoring: Monitoring;
  toolTimeoutMs: number;
  logError: (error: unknown, tool: string) => void;
}

interface Outcome {
  result: CallToolResult;
  outcome: ToolOutcome;
  error?: string;
}

function failure(outcome: ToolOutcome, message: string): Outcome {
  return {
    result: { content: [{ type: "text", text: message }], isError: true },
    outcome,
    error: message,
  };
}

/** The content type that lets a client make the most of a file. */
export function fileContent({ name, mimeType, data }: FileResult): CallToolResult["content"] {
  const type = mimeType.split(";")[0]!.trim().toLowerCase();
  const about = { type: "text" as const, text: `${name} (${type}, ${data.length} bytes)` };
  if (/^image\/(png|jpeg|gif|webp)$/.test(type)) {
    return [about, { type: "image", data: data.toString("base64"), mimeType: type }];
  }
  if (type.startsWith("audio/")) {
    return [about, { type: "audio", data: data.toString("base64"), mimeType: type }];
  }
  const uri = `file:///${encodeURIComponent(name)}`;
  const resource = /^text\/|^application\/(json|xml|x-yaml)$/.test(type)
    ? { uri, mimeType: type, text: data.toString("utf8") }
    : { uri, mimeType: type, blob: data.toString("base64") };
  return [about, { type: "resource", resource }];
}

export function toolName(slug: string, tool: string): string {
  return `${slug}__${tool}`.slice(0, 64);
}

function userTools(installs: Installs, userId: string, signal: AbortSignal) {
  const tools = new Map<
    string,
    { meta: Tool; connectorId: string; tool: string; run: (args: unknown) => Promise<Outcome> }
  >();
  for (const { row, connector, slug } of installs.active(userId)) {
    for (const tool of connector.tools(installs.context(row, signal))) {
      // Skipped here so that a disabled tool can be neither listed nor called.
      if (row.disabledTools.includes(tool.name)) continue;
      const name = toolName(slug, tool.name);
      tools.set(name, {
        connectorId: connector.id,
        tool: tool.name,
        meta: {
          name,
          description: `[${row.displayName}] ${tool.description}`,
          inputSchema: z.toJSONSchema(tool.input, { io: "input" }) as Tool["inputSchema"],
        },
        run: async (args) => {
          const parsed = tool.input.safeParse(args ?? {});
          if (!parsed.success) {
            return failure("invalid_input", `Invalid input:\n${z.prettifyError(parsed.error)}`);
          }
          const result = await tool.handler(parsed.data as never);
          if (result instanceof FileResult) {
            return { result: { content: fileContent(result) }, outcome: "success" };
          }
          const text = typeof result === "string" ? result : JSON.stringify(result ?? null);
          return { result: { content: [{ type: "text", text }] }, outcome: "success" };
        },
      });
    }
  }
  return tools;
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

    const started = performance.now();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<Outcome>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(failure("timeout", `Tool timed out after ${options.toolTimeoutMs / 1000}s`));
      }, options.toolTimeoutMs);
    });
    let done: Outcome;
    try {
      done = await Promise.race([tool.run(params.arguments), timeout]);
    } catch (error) {
      if (error instanceof ConnectorError) {
        done = failure("error", error.message);
      } else {
        options.logError(error, params.name);
        done = failure("internal_error", "The tool failed unexpectedly. Check the mcpberth logs.");
      }
    } finally {
      clearTimeout(timer);
    }

    try {
      options.monitoring.record({
        userId,
        connectorId: tool.connectorId,
        tool: tool.tool,
        name: params.name,
        outcome: done.outcome,
        error: done.error,
        durationMs: Math.round(performance.now() - started),
      });
    } catch (error) {
      // Monitoring must never fail a call that already happened.
      options.logError(error, params.name);
    }
    return done.result;
  });

  return server;
}
