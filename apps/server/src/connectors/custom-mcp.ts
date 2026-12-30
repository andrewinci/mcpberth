import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { version } from "../version.js";
import {
  type Connector,
  ConnectorError,
  type InstallContext,
  McpResult,
  type ToolDefinition,
} from "./types.js";

const MAX_TOOLS = 200;
const MAX_SCHEMA = 20_000;

/** Cloud metadata services, which hand out credentials to anyone who can reach them. */
const BLOCKED_HOSTS = /^(169\.254\.|\[fe80:|\[fd00:ec2:|metadata\.google\.internal$)/i;

const serverUrl = z
  .url({ protocol: /^https?$/, error: "Must be an http or https URL" })
  .refine((value) => {
    const url = URL.parse(value);
    return !url || (!url.username && !url.password && !url.hash);
  }, "Must not contain credentials or a fragment");

export interface RemoteTool {
  /** Name shown to our clients. */
  name: string;
  /** Name on the remote server. */
  remote: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

function target(ctx: InstallContext): URL {
  const parsed = serverUrl.safeParse(ctx.config.url);
  if (!parsed.success) throw new ConnectorError("Set a valid MCP server URL.");
  const url = new URL(parsed.data);
  const allowed = ctx.allowedMcpHosts ?? [];
  if (BLOCKED_HOSTS.test(url.hostname) || (allowed.length && !allowed.includes(url.hostname))) {
    throw new ConnectorError(`This server does not allow connecting to ${url.hostname}.`);
  }
  return url;
}

async function withClient<T>(ctx: InstallContext, action: (client: Client) => Promise<T>) {
  const url = target(ctx);
  const value = ctx.getSecret("header_value");
  const headers: Record<string, string> = value
    ? { [String(ctx.config.header_name || "Authorization")]: value }
    : {};
  // Redirects are refused: they could lead the credentials, or us, somewhere else.
  const request: typeof fetch = (input, init) =>
    ctx.fetch(input, {
      ...init,
      redirect: "error",
      signal: init?.signal ? AbortSignal.any([init.signal, ctx.signal]) : ctx.signal,
    });
  const options = { fetch: request, requestInit: { headers } };
  const transport = url.pathname.endsWith("/sse")
    ? new SSEClientTransport(url, {
        ...options,
        eventSourceInit: {
          fetch: (input, init) =>
            request(input, { ...init, headers: { ...init.headers, ...headers } }),
        },
      })
    : new StreamableHTTPClientTransport(url, options);
  const client = new Client({ name: "mcpberth", version });
  try {
    await client.connect(transport);
    return await action(client);
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    const message = error instanceof Error ? error.message.slice(0, 300) : "unknown error";
    throw new ConnectorError(`The MCP server at ${url.host} failed: ${message}`);
  } finally {
    await client.close().catch(() => {});
  }
}

/** Fits a remote tool name into what clients accept, without two becoming the same. */
export function localName(remote: string, used: Set<string>): string {
  const base = remote.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 36) || "tool";
  let name = base;
  for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
  used.add(name);
  return name;
}

async function discover(ctx: InstallContext): Promise<RemoteTool[]> {
  return withClient(ctx, async (client) => {
    const used = new Set<string>();
    const found: RemoteTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10 && found.length < MAX_TOOLS; page++) {
      const result = await client.listTools(cursor ? { cursor } : undefined);
      for (const tool of result.tools.slice(0, MAX_TOOLS - found.length)) {
        const small = JSON.stringify(tool.inputSchema).length <= MAX_SCHEMA;
        found.push({
          name: localName(tool.name, used),
          remote: tool.name,
          description: (tool.description ?? "").slice(0, 1_000),
          inputSchema: small ? tool.inputSchema : { type: "object" },
        });
      }
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return found;
  });
}

const tools = (ctx: InstallContext): ToolDefinition[] =>
  ((ctx.discovered ?? []) as RemoteTool[]).map((tool) => ({
    name: tool.name,
    description: tool.description,
    input: z.looseObject({}),
    inputSchema: tool.inputSchema,
    handler: async (args: Record<string, unknown>) =>
      withClient(ctx, async (client) => {
        const result = await client.callTool({ name: tool.remote, arguments: args });
        return new McpResult(result as CallToolResult);
      }),
  }));

export const customMcp: Connector = {
  id: "custom-mcp",
  category: "developer",
  name: "Custom MCP server",
  description: "Expose the tools of another MCP server through your mcpberth endpoint.",
  icon: "🔌",
  highlights: [
    "Works with Streamable HTTP and SSE servers, with no login or a fixed header",
    "Only add servers you trust: their tool descriptions reach your assistant",
  ],
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/custom-mcp.md",
  namedByInstall: true,
  configSchema: z.object({
    url: serverUrl.meta({ title: "Server URL", description: "e.g. https://example.com/mcp" }),
    header_name: z
      .string()
      .regex(/^[A-Za-z0-9-]+$/, "Not a header name")
      .optional()
      .meta({ title: "Header name", description: "Defaults to Authorization" }),
    header_value: z
      .string()
      .max(4_000)
      .regex(/^[^\r\n]*$/, "Must be a single line")
      .optional()
      .meta({ title: "Header value", description: "e.g. Bearer abc123", secret: true }),
  }),
  discover,
  async healthcheck(ctx) {
    await withClient(ctx, (client) => client.ping());
  },
  tools,
};
