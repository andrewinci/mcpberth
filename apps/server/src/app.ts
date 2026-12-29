import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import secureSession from "@fastify/secure-session";
import fastifyStatic from "@fastify/static";
import { sql } from "drizzle-orm";
import Fastify from "fastify";
import type { AppContext } from "./context.js";
import { SecretBox, sha256 } from "./crypto.js";
import type { Db } from "./db/index.js";
import { type Env, oauthClients } from "./env.js";
import { Sessions } from "./mcp/sessions.js";
import { apiRoutes } from "./routes/api.js";
import { authRoutes } from "./routes/auth.js";
import { mcpRoutes } from "./routes/mcp.js";
import { oauthServerRoutes } from "./routes/oauth-server.js";
import { metricsRoutes } from "./routes/metrics.js";
import { Installs } from "./services/installs.js";
import { OAuthServer } from "./services/oauth-server.js";
import { Monitoring } from "./services/monitoring.js";
import { Tokens } from "./services/tokens.js";

const publicDir = join(dirname(fileURLToPath(import.meta.url)), "public");
const SESSION_SECONDS = 7 * 24 * 60 * 60;

export async function buildApp(env: Env, db: Db, options: { fetch?: typeof fetch } = {}) {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      // Query strings carry OAuth codes, so only the path is logged.
      serializers: {
        req: (req) => ({ method: req.method, url: req.url.split("?")[0] }),
      },
    },
    forceCloseConnections: true,
  });

  const sessions = new Sessions();
  const ctx: AppContext = {
    env,
    db,
    installs: new Installs(db, new SecretBox(env.MCPBERTH_ENCRYPTION_KEY), options.fetch ?? fetch, {
      oauthClients: oauthClients(env),
      allowedServers: env.OPENCODE_URLS,
    }),
    tokens: new Tokens(db),
    oauth: new OAuthServer(db, env.OAUTH_REDIRECT_HOSTS),
    sessions,
    monitoring: new Monitoring(db, () => sessions.size),
  };

  await app.register(secureSession, {
    key: Buffer.from(sha256(env.SESSION_SECRET), "hex"),
    cookieName: "mcpberth_session",
    expiry: SESSION_SECONDS,
    cookie: {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: env.BASE_URL.startsWith("https:"),
      maxAge: SESSION_SECONDS,
    },
  });

  app.setErrorHandler<Error & { statusCode?: number }>((error, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error({ err: error }, "request failed");
    return reply
      .code(status)
      .send({ error: status >= 500 ? "Internal server error" : error.message });
  });

  // The consent page must not be clickable from inside someone else's frame.
  app.addHook("onSend", async (_request, reply) => {
    reply.header("x-frame-options", "DENY");
    reply.header("content-security-policy", "frame-ancestors 'none'");
  });

  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async () => {
    db.run(sql`select 1`);
    return { status: "ok" };
  });

  metricsRoutes(app, ctx);
  authRoutes(app, ctx);
  mcpRoutes(app, ctx);
  await app.register(async (scope) => oauthServerRoutes(scope, ctx));
  await app.register(async (scope) => apiRoutes(scope, ctx));

  if (existsSync(publicDir)) {
    await app.register(fastifyStatic, { root: publicDir });
    app.setNotFoundHandler((request, reply) => {
      const spaRoute =
        request.method === "GET" && !/^\/(api|auth|oauth|\.well-known)\//.test(request.url);
      return spaRoute ? reply.sendFile("index.html") : reply.code(404).send({ error: "Not found" });
    });
  }

  app.addHook("preClose", async () => ctx.sessions.closeAll());

  return app;
}
