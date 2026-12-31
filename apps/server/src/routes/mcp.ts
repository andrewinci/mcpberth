import { randomUUID } from "node:crypto";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { createMcpHandler, isLegacyRequest } from "@modelcontextprotocol/server";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AppContext } from "../context.js";
import { isUserAllowed } from "../env.js";
import { createMcpServer, createSkillsServer } from "../mcp/aggregator.js";
import { type Caller, callerOf, callers } from "../mcp/caller.js";
import { RateLimiter } from "../mcp/rate-limit.js";

function rpcError(reply: FastifyReply, status: number, message: string) {
  return reply.code(status).send({ jsonrpc: "2.0", error: { code: -32000, message }, id: null });
}

export function mcpRoutes(app: FastifyInstance, ctx: AppContext) {
  const limiter = new RateLimiter(ctx.env.RATE_LIMIT_PER_MINUTE);
  // Bounds how much an attacker can write to the audit log.
  const failedAttempts = new RateLimiter(10);

  function authenticate(request: FastifyRequest, reply: FastifyReply) {
    const token = /^Bearer (mb_[A-Za-z0-9]{32})$/i.exec(request.headers.authorization ?? "")?.[1];
    const auth = token ? ctx.tokens.authenticate(token) : undefined;
    if (!auth || !isUserAllowed(ctx.env, auth.user)) {
      if (!failedAttempts.hit(request.ip)) {
        ctx.monitoring.event({
          type: "mcp_auth_failed",
          userId: auth?.userId,
          detail: token ? `Unknown token ${token.slice(0, 8)}…` : "No token",
          ...callerOf(request, ctx.env.TRUST_PROXY),
        });
      }
      void rpcError(reply.header("www-authenticate", "Bearer"), 401, "Unauthorized");
      return undefined;
    }
    const retryAfter = limiter.hit(auth.tokenId);
    if (retryAfter) {
      void rpcError(reply.header("retry-after", retryAfter), 429, "Rate limit exceeded");
      return undefined;
    }
    const caller: Caller = {
      ...callerOf(request, ctx.env.TRUST_PROXY),
      tokenId: auth.tokenId,
      tokenName: auth.tokenName,
    };
    return { userId: auth.userId, tokenId: auth.tokenId, caller };
  }

  const options = {
    installs: ctx.installs,
    monitoring: ctx.monitoring,
    skills: ctx.skills,
    skillsChanged: (id: string) => ctx.sessions.toolsChanged(id),
    toolTimeoutMs: ctx.env.TOOL_TIMEOUT_MS,
    logError: (err: unknown, tool: string) => app.log.error({ err, tool }, "tool call failed"),
  };
  const server = (userId: string) => createMcpServer(userId, options);

  /** The request as the 2026-07-28 handler takes it. */
  function webRequest(request: FastifyRequest, reply: FastifyReply) {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    const gone = new AbortController();
    reply.raw.on("close", () => gone.abort());
    return new Request(`${ctx.env.BASE_URL}/mcp`, {
      method: request.method,
      headers,
      body: request.method === "POST" ? JSON.stringify(request.body) : undefined,
      signal: gone.signal,
    });
  }

  function recordConnection(userId: string, caller: Caller, body: unknown) {
    const { method, params } = (body ?? {}) as {
      method?: string;
      params?: { _meta?: Record<string, { name?: unknown; version?: unknown } | undefined> };
    };
    if (method !== "server/discover") return;
    const client = params?._meta?.["io.modelcontextprotocol/clientInfo"];
    ctx.monitoring.event({
      userId,
      type: "mcp_connected",
      ...caller,
      clientName: typeof client?.name === "string" ? client.name.slice(0, 100) : undefined,
      clientVersion: typeof client?.version === "string" ? client.version.slice(0, 50) : undefined,
    });
  }

  app.route({
    method: ["GET", "POST", "DELETE"],
    url: "/mcp",
    handler: async (request, reply) => {
      const auth = authenticate(request, reply);
      if (!auth) return reply;

      const web = webRequest(request, reply);
      if (!(await isLegacyRequest(web, request.body))) {
        const handler = ctx.sessions.handler(auth.userId, auth.tokenId, () =>
          createMcpHandler(() => createSkillsServer(auth.userId, options), {
            legacy: "reject",
            maxSubscriptions: 20,
            onerror: (err) => app.log.warn({ err }, "MCP request failed"),
          }),
        );
        recordConnection(auth.userId, auth.caller, request.body);
        return reply.send(
          await callers.run(auth.caller, () => handler.fetch(web, { parsedBody: request.body })),
        );
      }

      const sessionId = request.headers["mcp-session-id"];
      let transport: StreamableHTTPServerTransport;
      if (typeof sessionId === "string") {
        const session = ctx.sessions.get(sessionId, auth.tokenId);
        if (!(session?.transport instanceof StreamableHTTPServerTransport)) {
          return rpcError(reply, 404, "Session not found");
        }
        transport = session.transport;
      } else if (request.method === "POST" && isInitializeRequest(request.body)) {
        const mcp = server(auth.userId);
        const created: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
          sessionIdGenerator: randomUUID,
          onsessioninitialized: (id) => {
            const { userId, tokenId } = auth;
            ctx.sessions.add(id, { userId, tokenId, server: mcp, transport: created });
          },
        });
        created.onclose = () => {
          if (created.sessionId) ctx.sessions.remove(created.sessionId);
        };
        await mcp.connect(created);
        transport = created;
      } else {
        return rpcError(reply, 400, "Missing Mcp-Session-Id header");
      }

      reply.hijack();
      await callers.run(auth.caller, () =>
        transport.handleRequest(request.raw, reply.raw, request.body),
      );
      return reply;
    },
  });

  app.get("/sse", async (request, reply) => {
    const auth = authenticate(request, reply);
    if (!auth) return reply;
    reply.hijack();
    const transport = new SSEServerTransport("/messages", reply.raw);
    const mcp = server(auth.userId);
    const { userId, tokenId } = auth;
    ctx.sessions.add(transport.sessionId, { userId, tokenId, server: mcp, transport });
    reply.raw.on("close", () => ctx.sessions.close(transport.sessionId));
    await mcp.connect(transport);
    return reply;
  });

  app.post<{ Querystring: { sessionId?: string } }>("/messages", async (request, reply) => {
    const auth = authenticate(request, reply);
    if (!auth) return reply;
    const session = ctx.sessions.get(request.query.sessionId ?? "", auth.tokenId);
    if (!(session?.transport instanceof SSEServerTransport)) {
      return rpcError(reply, 404, "Session not found");
    }
    reply.hijack();
    const { transport } = session;
    await callers.run(auth.caller, () =>
      transport.handlePostMessage(request.raw, reply.raw, request.body),
    );
    return reply;
  });
}
