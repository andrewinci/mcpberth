import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListToolsRequestSchema,
  McpError,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import type { ToolOutcome } from "@mcpberth/shared";
import { z } from "zod";
import { ConnectorError, FileResult, McpResult } from "../connectors/types.js";
import type { Installs } from "../services/installs.js";
import type { Monitoring } from "../services/monitoring.js";
import type { Skills } from "../services/skills.js";
import { callers } from "./caller.js";
import { version } from "../version.js";

export interface AggregatorOptions {
  installs: Installs;
  monitoring: Monitoring;
  skills: Skills;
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
    {
      meta: Tool;
      connectorId: string;
      tool: string;
      installId?: string;
      installName?: string;
      run: (args: unknown) => Promise<Outcome>;
    }
  >();
  for (const { row, connector, slug } of installs.active(userId)) {
    for (const tool of connector.tools(installs.context(row, signal))) {
      // Skipped here so that a disabled tool can be neither listed nor called.
      if (row.disabledTools.includes(tool.name)) continue;
      const name = toolName(slug, tool.name);
      tools.set(name, {
        connectorId: connector.id,
        installId: row.id,
        installName: row.displayName,
        tool: tool.name,
        meta: {
          name,
          description: `[${row.displayName}] ${tool.description}`,
          inputSchema: (tool.inputSchema ??
            z.toJSONSchema(tool.input, { io: "input" })) as Tool["inputSchema"],
        },
        run: async (args) => {
          const parsed = tool.input.safeParse(args ?? {});
          if (!parsed.success) {
            return failure("invalid_input", `Invalid input:\n${z.prettifyError(parsed.error)}`);
          }
          const result = await tool.handler(parsed.data as never);
          if (result instanceof McpResult) {
            const { isError, content } = result.result;
            const first = content?.[0];
            return {
              result: result.result,
              outcome: isError ? "error" : "success",
              ...(isError && first?.type === "text" && { error: first.text }),
            };
          }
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

const SKILL_TOOL = "skills__load";

/** One tool for all skills: the model sees what each is for, and loads the one it needs. */
function skillTool(skills: Skills, userId: string): Tool | undefined {
  const own = skills.list(userId);
  if (own.length === 0) return undefined;
  const index = own.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n");
  return {
    name: SKILL_TOOL,
    description: `Load the instructions of one of the user's skills, then follow them. Use it when the request matches a skill:\n${index}`,
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", enum: own.map((skill) => skill.name) } },
      required: ["name"],
    },
  };
}

export function createMcpServer(userId: string, options: AggregatorOptions): Server {
  const server = new Server(
    { name: "mcpberth", version },
    { capabilities: { tools: { listChanged: true }, prompts: { listChanged: true } } },
  );

  /** Who is calling, as far as the client and the request tell. */
  const who = () => {
    const client = server.getClientVersion();
    return {
      ...callers.getStore(),
      clientName: client?.name.slice(0, 100),
      clientVersion: client?.version.slice(0, 50),
    };
  };

  server.oninitialized = () => {
    try {
      options.monitoring.event({ userId, type: "mcp_connected", ...who() });
    } catch (error) {
      options.logError(error, "initialize");
    }
  };

  const record = (
    call: { connectorId: string; tool: string; installId?: string; installName?: string },
    name: string,
    done: { outcome: ToolOutcome; error?: string },
    durationMs: number,
    sessionId: string | undefined,
  ) => {
    try {
      options.monitoring.record({
        ...who(),
        userId,
        connectorId: call.connectorId,
        tool: call.tool,
        installId: call.installId,
        installName: call.installName,
        sessionId,
        name,
        outcome: done.outcome,
        error: done.error,
        durationMs,
      });
    } catch (error) {
      // Monitoring must never fail a call that already happened.
      options.logError(error, name);
    }
  };

  const loadSkill = (wanted: unknown, called: string, sessionId: string | undefined) => {
    const skill = options.skills.list(userId).find((s) => s.name === wanted);
    if (!skill) return undefined;
    const call = { connectorId: "skills", tool: skill.name, installName: "Skills" };
    record(call, called, { outcome: "success" }, 0, sessionId);
    return skill;
  };

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const skills = skillTool(options.skills, userId);
    const tools = listToolSummaries(options.installs, userId);
    return { tools: skills ? [...tools, skills] : tools };
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: options.skills.list(userId).map((skill) => ({
      name: skill.name,
      description: skill.description,
    })),
  }));

  server.setRequestHandler(GetPromptRequestSchema, async ({ params }, extra) => {
    const skill = loadSkill(params.name, `prompt:${params.name}`, extra.sessionId);
    if (!skill) throw new McpError(ErrorCode.InvalidParams, `Unknown prompt: ${params.name}`);
    return {
      description: skill.description,
      messages: [{ role: "user", content: { type: "text", text: skill.instructions } }],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
    if (params.name === SKILL_TOOL) {
      const skill = loadSkill(params.arguments?.name, SKILL_TOOL, extra.sessionId);
      if (!skill) return failure("invalid_input", "No such skill").result;
      return { content: [{ type: "text", text: skill.instructions }] };
    }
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

    const elapsed = Math.round(performance.now() - started);
    record(tool, params.name, done, elapsed, extra.sessionId);
    return done.result;
  });

  return server;
}
