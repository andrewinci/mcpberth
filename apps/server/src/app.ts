import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import secureSession from "@fastify/secure-session";
import fastifyStatic from "@fastify/static";
import { sql } from "drizzle-orm";
import Fastify from "fastify";
import { connectors } from "./connectors/registry.js";
import type { AppContext } from "./context.js";
import { SecretBox, sha256 } from "./crypto.js";
import type { Db } from "./db/index.js";
import { type Env, isUserAllowed, oauthClients, telegramApp } from "./env.js";
import { Sessions } from "./mcp/sessions.js";
import { EgressPolicy } from "./net/egress.js";
import { apiRoutes } from "./routes/api.js";
import { authRoutes } from "./routes/auth.js";
import { mcpRoutes } from "./routes/mcp.js";
import { metricsRoutes } from "./routes/metrics.js";
import { Installs } from "./services/installs.js";
import { Monitoring } from "./services/monitoring.js";
import { Skills } from "./services/skills.js";
import { Tokens } from "./services/tokens.js";

const publicDir = join(dirname(fileURLToPath(import.meta.url)), "public");
const SESSION_SECONDS = 7 * 24 * 60 * 60;

// The UI is a Vite build with no inline scripts or styles, so the policy can be strict.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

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
    trustProxy: env.TRUST_PROXY,
  });

  const https = env.BASE_URL.startsWith("https:");
  app.addHook("onSend", async (_request, reply) => {
    reply.header("content-security-policy", CONTENT_SECURITY_POLICY);
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "same-origin");
    reply.header("permissions-policy", "camera=(), microphone=(), geolocation=()");
    reply.header("cross-origin-opener-policy", "same-origin");
    if (https) reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
  });

  const sessions = new Sessions();
  const ctx: AppContext = {
    env,
    db,
    installs: new Installs(db, new SecretBox(env.MCPBERTH_ENCRYPTION_KEY), options.fetch ?? fetch, {
      oauthClients: oauthClients(env),
      telegramApp: telegramApp(env),
      egress: new EgressPolicy(env.OUTBOUND_ALLOWED_HOSTS),
    }),
    tokens: new Tokens(db),
    skills: new Skills(db),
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
      secure: https,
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

  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async () => {
    db.run(sql`select 1`);
    return { status: "ok" };
  });

  metricsRoutes(app, ctx);
  authRoutes(app, ctx);
  mcpRoutes(app, ctx);
  await app.register(async (scope) => apiRoutes(scope, ctx));

  if (existsSync(publicDir)) {
    await app.register(fastifyStatic, { root: publicDir });
    app.setNotFoundHandler((request, reply) => {
      const spaRoute = request.method === "GET" && !/^\/(api|auth|oauth)\//.test(request.url);
      return spaRoute ? reply.sendFile("index.html") : reply.code(404).send({ error: "Not found" });
    });
  }

  app.addHook("onReady", async () => {
    for (const { row, connector, user } of ctx.installs.resumable()) {
      if (!isUserAllowed(env, user)) continue;
      try {
        connector.signIn!.resume!(ctx.installs.context(row, AbortSignal.timeout(5_000)));
      } catch (error) {
        app.log.warn({ err: error, installId: row.id }, "could not reconnect");
      }
    }
  });
  app.addHook("preClose", async () => {
    ctx.sessions.closeAll();
    for (const connector of connectors.values()) connector.close?.();
  });

  return app;
}
