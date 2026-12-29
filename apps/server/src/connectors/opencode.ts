import { z } from "zod";
import { type Connector, ConnectorError, defineTool, type InstallContext } from "./types.js";

const MAX_TEXT = 20_000;

/**
 * The server to talk to. Only the operator's addresses are allowed, or any user could make
 * mcpberth send requests to hosts on its network.
 */
function server(ctx: InstallContext): string {
  const url = String(ctx.config.server_url || ctx.allowedServers[0] || "");
  if (!ctx.allowedServers.includes(url)) {
    throw new ConnectorError("This OpenCode server is not listed in OPENCODE_URLS.");
  }
  return url;
}

async function api<T>(
  ctx: InstallContext,
  path: string,
  options: { method?: string; query?: Record<string, string | undefined>; body?: unknown } = {},
): Promise<T> {
  const url = new URL(server(ctx) + path);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  const password = ctx.getSecret("password") ?? "";
  let response: Response;
  try {
    response = await ctx.fetch(url, {
      method: options.method ?? "GET",
      headers: {
        authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
        ...(options.body !== undefined && { "content-type": "application/json" }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      // A redirect could lead off the allowed list.
      redirect: "error",
      signal: ctx.signal,
    });
  } catch {
    throw new ConnectorError(`Cannot reach the OpenCode server at ${server(ctx)}`);
  }
  if (response.status === 401) throw new ConnectorError("OpenCode rejected the password.");
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as { message?: string };
    throw new ConnectorError(
      `OpenCode error ${response.status}: ${error.message ?? response.statusText}`,
    );
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

interface Message {
  id: string;
  type: string;
  text?: string;
  content?: { type: string; text?: string; name?: string; state?: { status?: string } }[];
  time?: { created?: number; completed?: number };
  error?: { message?: string };
}

/** Keeps what was said and which tools ran; reasoning and tool output are left out. */
export function transcript(messages: Message[]) {
  return messages
    .filter((m) => m.type === "user" || m.type === "assistant" || m.type === "synthetic")
    .map((m) => ({
      id: m.id,
      role: m.type,
      text: (
        m.text ??
        m.content
          ?.filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n")
      )?.slice(0, MAX_TEXT),
      tools: m.content
        ?.filter((part) => part.type === "tool")
        .map((part) => `${part.name} (${part.state?.status})`),
      error: m.error?.message,
    }));
}

const sessionID = z.string().regex(/^ses[\w-]*$/, "Not a session ID");
const sessionPath = (id: string) => `/api/session/${encodeURIComponent(id)}`;

export const opencode: Connector = {
  id: "opencode",
  name: "OpenCode",
  description: "Start coding agent sessions on an OpenCode server, send prompts and read replies.",
  icon: "🧑‍💻",
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/opencode.md",
  usesAllowedServers: true,
  configSchema: z.object({
    server_url: z.string().optional().meta({ title: "Server", dynamicOptions: true }),
    password: z
      .string()
      .min(1)
      .meta({ title: "Server password", description: "OPENCODE_PASSWORD", secret: true }),
  }),
  async options(ctx) {
    const [first, ...others] = ctx.allowedServers;
    return {
      server_url: [
        { value: "", label: `${first} (default)` },
        ...others.map((url) => ({ value: url, label: url })),
      ],
    };
  },
  async healthcheck(ctx) {
    await api(ctx, "/api/info");
  },
  tools: (ctx) => [
    defineTool({
      name: "list_projects",
      description: "List the projects the server knows, with their directories",
      input: z.object({}),
      handler: async () => api(ctx, "/api/project"),
    }),
    defineTool({
      name: "list_sessions",
      description: "List recent sessions",
      input: z.object({
        search: z.string().optional(),
        directory: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      handler: async (input) => {
        const result = await api<{ data: unknown[] }>(ctx, "/api/session", {
          query: {
            search: input.search,
            directory: input.directory,
            limit: String(input.limit ?? 20),
            order: "desc",
          },
        });
        return result.data;
      },
    }),
    defineTool({
      name: "get_session",
      description: "Get a session, whether it is still working, and any permission it waits for",
      input: z.object({ sessionID }),
      handler: async (input) => {
        const [session, active, permissions] = await Promise.all([
          api<{ data: unknown }>(ctx, sessionPath(input.sessionID)),
          api<{ data: Record<string, unknown> }>(ctx, "/api/session/active"),
          api<{ data: unknown[] }>(ctx, `${sessionPath(input.sessionID)}/permission`),
        ]);
        return {
          session: session.data,
          working: input.sessionID in active.data,
          pendingPermissions: permissions.data,
        };
      },
    }),
    defineTool({
      name: "create_session",
      description: "Start a new session",
      input: z.object({
        directory: z.string().optional().describe("Absolute path on the OpenCode server"),
        title: z.string().optional(),
        agent: z.string().optional(),
      }),
      handler: async ({ directory, title, agent }) => {
        const result = await api<{ data: unknown }>(ctx, "/api/session", {
          method: "POST",
          body: { title, agent, ...(directory && { location: { directory } }) },
        });
        return result.data;
      },
    }),
    defineTool({
      name: "send_prompt",
      description:
        "Send a message to a session. Returns at once; poll get_session and get_messages for the reply.",
      input: z.object({
        sessionID,
        text: z.string().min(1),
        delivery: z
          .enum(["steer", "queue"])
          .optional()
          .describe("While busy: steer the current work, or queue for after it"),
      }),
      handler: async ({ sessionID: id, text, delivery }) => {
        await api(ctx, `${sessionPath(id)}/prompt`, { method: "POST", body: { text, delivery } });
        return { sent: true };
      },
    }),
    defineTool({
      name: "get_messages",
      description: "Read the latest messages of a session, oldest first",
      input: z.object({ sessionID, limit: z.number().int().min(1).max(100).optional() }),
      handler: async (input) => {
        const result = await api<{ data: Message[] }>(
          ctx,
          `${sessionPath(input.sessionID)}/message`,
          { query: { limit: String(input.limit ?? 10), order: "desc" } },
        );
        return transcript([...result.data].reverse());
      },
    }),
    defineTool({
      name: "interrupt_session",
      description: "Stop what a session is doing",
      input: z.object({ sessionID }),
      handler: async (input) =>
        api(ctx, `${sessionPath(input.sessionID)}/interrupt`, { method: "POST" }),
    }),
    defineTool({
      name: "reply_permission",
      description: "Allow or reject an action a session is asking permission for",
      // Lets one model approve what another wants to run, so a person has to opt in.
      defaultDisabled: true,
      input: z.object({
        sessionID,
        requestID: z.string().regex(/^[\w-]+$/),
        decision: z.enum(["once", "always", "reject"]),
      }),
      handler: async (input) => {
        await api(ctx, `${sessionPath(input.sessionID)}/permission/${input.requestID}/reply`, {
          method: "POST",
          body: { decision: input.decision },
        });
        return { replied: input.decision };
      },
    }),
  ],
};
