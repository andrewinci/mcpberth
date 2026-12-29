import { randomUUID } from "node:crypto";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AppContext } from "../context.js";
import { isUserAllowed } from "../env.js";
import { createMcpServer } from "../mcp/aggregator.js";
import { RateLimiter } from "../mcp/rate-limit.js";

function rpcError(reply: FastifyReply, status: number, message: string) {
  return reply.code(status).send({ jsonrpc: "2.0", error: { code: -32000, message }, id: null });
}

export function mcpRoutes(app: FastifyInstance, ctx: AppContext) {
  const limiter = new RateLimiter(ctx.env.RATE_LIMIT_PER_MINUTE);

  function authenticate(request: FastifyRequest, reply: FastifyReply) {
    const token = /^Bearer (mb_[A-Za-z0-9]{32})$/i.exec(request.headers.authorization ?? "")?.[1];
    const auth = token ? ctx.tokens.authenticate(token) : undefined;
    if (!auth || !isUserAllowed(ctx.env, auth.user)) {
      // Tells apps without a token where to start the OAuth flow.
      const metadata = `${ctx.env.BASE_URL}/.well-known/oauth-protected-resource/mcp`;
      const challenge = `Bearer resource_metadata="${metadata}"`;
      void rpcError(reply.header("www-authenticate", challenge), 401, "Unauthorized");
      return undefined;
    }
    const retryAfter = limiter.hit(auth.tokenId);
    if (retryAfter) {
      void rpcError(reply.header("retry-after", retryAfter), 429, "Rate limit exceeded");
      return undefined;
    }
    return auth;
  }

  const server = (userId: string) =>
    createMcpServer(userId, {
      installs: ctx.installs,
      monitoring: ctx.monitoring,
      toolTimeoutMs: ctx.env.TOOL_TIMEOUT_MS,
      logError: (err, tool) => app.log.error({ err, tool }, "tool call failed"),
    });

  app.route({
    method: ["GET", "POST", "DELETE"],
    url: "/mcp",
    handler: async (request, reply) => {
      const auth = authenticate(request, reply);
      if (!auth) return reply;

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
            ctx.sessions.add(id, { ...auth, server: mcp, transport: created });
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
      await transport.handleRequest(request.raw, reply.raw, request.body);
      return reply;
    },
  });

  app.get("/sse", async (request, reply) => {
    const auth = authenticate(request, reply);
    if (!auth) return reply;
    reply.hijack();
    const transport = new SSEServerTransport("/messages", reply.raw);
    const mcp = server(auth.userId);
    ctx.sessions.add(transport.sessionId, { ...auth, server: mcp, transport });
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
    await session.transport.handlePostMessage(request.raw, reply.raw, request.body);
    return reply;
  });
}
