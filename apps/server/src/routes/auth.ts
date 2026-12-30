import { randomUUID, timingSafeEqual } from "node:crypto";
import { type AuthMethods, passwordLoginSchema } from "@mcpberth/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import * as oidc from "openid-client";
import type { AppContext } from "../context.js";
import { users } from "../db/schema.js";
import { sha256 } from "../crypto.js";
import { type Identity, isAdmin, isEmailAllowed, isUserAllowed, LOCAL_ISSUER } from "../env.js";
import { callerOf } from "../mcp/caller.js";
import { RateLimiter } from "../mcp/rate-limit.js";

declare module "@fastify/secure-session" {
  interface SessionData {
    userId: string;
    epoch: number;
    login: { verifier: string; state: string; nonce: string; expiresAt: number };
  }
}

export function currentUser(ctx: AppContext, request: FastifyRequest) {
  const id = request.session.get("userId");
  const user = id ? ctx.db.select().from(users).where(eq(users.id, id)).get() : undefined;
  if (!user || !isUserAllowed(ctx.env, user)) return undefined;
  if ((request.session.get("epoch") ?? 0) !== user.sessionEpoch) return undefined;
  request.session.touch();
  return { ...user, isAdmin: isAdmin(ctx.env, user) };
}

function denied(reply: FastifyReply, message: string) {
  return reply.code(403).type("text/plain").send(`Login failed: ${message}`);
}

export function authRoutes(app: FastifyInstance, ctx: AppContext) {
  const { env, db } = ctx;
  const redirectUri = `${env.BASE_URL}/auth/callback`;
  let discovered: Promise<oidc.Configuration> | undefined;

  function signIn(request: FastifyRequest, identity: Identity, name: string | null) {
    const now = Date.now();
    const profile = {
      email: identity.email,
      name,
      isAdmin: isAdmin(env, identity),
      lastLoginAt: now,
    };
    db.insert(users)
      .values({ ...identity, ...profile, id: randomUUID(), createdAt: now })
      .onConflictDoUpdate({ target: [users.oidcIssuer, users.oidcSubject], set: profile })
      .run();
    const user = db
      .select()
      .from(users)
      .where(
        and(eq(users.oidcIssuer, identity.oidcIssuer), eq(users.oidcSubject, identity.oidcSubject)),
      )
      .get()!;

    request.session.regenerate();
    request.session.set("userId", user.id);
    request.session.set("epoch", user.sessionEpoch);
    ctx.monitoring.event({
      userId: user.id,
      type: "login",
      detail: identity.oidcIssuer === LOCAL_ISSUER ? "password" : "single sign-on",
      ...callerOf(request, env.TRUST_PROXY),
    });
  }

  app.get("/auth/methods", async (): Promise<AuthMethods> => ({
    oidc: Boolean(env.OIDC_ISSUER),
    password: Boolean(env.ADMIN_USERNAME),
  }));

  const attempts = new RateLimiter(10);
  // Compares digests so that neither the length nor the content leaks through timing.
  const matches = (given: string, expected: string) =>
    timingSafeEqual(Buffer.from(sha256(given)), Buffer.from(sha256(expected)));

  app.post("/auth/password", async (request, reply) => {
    const { ADMIN_USERNAME: username, ADMIN_PASSWORD: password } = env;
    if (!username || !password) return reply.code(404).send({ error: "Not found" });
    if (request.headers["x-requested-with"] !== "mcpberth") {
      return reply.code(403).send({ error: "Missing X-Requested-With header" });
    }
    const retryAfter = attempts.hit(request.ip);
    if (retryAfter) {
      return reply
        .code(429)
        .header("retry-after", retryAfter)
        .send({ error: "Too many attempts, please wait a minute" });
    }
    const body = passwordLoginSchema.safeParse(request.body);
    const userOk = body.success && matches(body.data.username, username);
    const passwordOk = body.success && matches(body.data.password, password);
    if (!userOk || !passwordOk) {
      request.log.warn({ ip: request.ip }, "password login failed");
      const caller = callerOf(request, env.TRUST_PROXY);
      ctx.monitoring.event({ type: "login_failed", detail: "password", ...caller });
      return reply.code(401).send({ error: "Wrong username or password" });
    }
    signIn(request, { oidcIssuer: LOCAL_ISSUER, oidcSubject: username, email: username }, null);
    return reply.code(204).send();
  });

  // Discovered on first use so that the app starts while the provider is unreachable.
  function provider() {
    const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: id, OIDC_CLIENT_SECRET: secret } = env;
    discovered ??= oidc
      .discovery(
        new URL(issuer!),
        id!,
        secret,
        undefined,
        issuer!.startsWith("http:") ? { execute: [oidc.allowInsecureRequests] } : undefined,
      )
      .catch((error: unknown) => {
        discovered = undefined;
        throw error;
      });
    return discovered;
  }

  app.get("/auth/login", async (request, reply) => {
    if (!env.OIDC_ISSUER) return reply.code(404).send({ error: "Not found" });
    const config = await provider();
    const login = {
      verifier: oidc.randomPKCECodeVerifier(),
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      expiresAt: Date.now() + 10 * 60_000,
    };
    request.session.set("login", login);
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      scope: "openid email profile",
      state: login.state,
      nonce: login.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(login.verifier),
      code_challenge_method: "S256",
    });
    return reply.redirect(url.href);
  });

  app.get("/auth/callback", async (request, reply) => {
    if (!env.OIDC_ISSUER) return reply.code(404).send({ error: "Not found" });
    const login = request.session.get("login");
    request.session.set("login", undefined);
    if (!login || login.expiresAt < Date.now()) {
      return denied(reply, "the login attempt expired, please try again");
    }

    const config = await provider();
    let claims: Record<string, unknown>;
    try {
      const url = new URL(redirectUri);
      url.search = new URL(request.url, env.BASE_URL).search;
      const tokens = await oidc.authorizationCodeGrant(config, url, {
        pkceCodeVerifier: login.verifier,
        expectedState: login.state,
        expectedNonce: login.nonce,
        idTokenExpected: true,
      });
      claims = { ...tokens.claims()! };
      if (!claims.email) {
        const info = await oidc.fetchUserInfo(config, tokens.access_token, String(claims.sub));
        claims = { ...claims, ...info };
      }
    } catch (error) {
      request.log.warn({ err: error }, "OIDC login failed");
      return denied(reply, "the identity provider response was rejected");
    }

    const { email, sub } = claims;
    if (typeof email !== "string" || !email) {
      return denied(reply, "the identity provider did not supply an email address");
    }
    if (claims.email_verified === false) return denied(reply, "your email address is not verified");
    if (!isEmailAllowed(env, email)) return denied(reply, "this account is not allowed");

    signIn(
      request,
      { oidcIssuer: config.serverMetadata().issuer, oidcSubject: String(sub), email },
      typeof claims.name === "string" ? claims.name : null,
    );
    return reply.redirect("/");
  });

  // Ends every web session of the user, including copies of the cookie. Tokens are separate.
  app.post("/auth/logout-all", async (request, reply) => {
    if (request.headers["x-requested-with"] !== "mcpberth") {
      return reply.code(403).send({ error: "Missing X-Requested-With header" });
    }
    const user = currentUser(ctx, request);
    if (!user) return reply.code(401).send({ error: "Not logged in" });
    db.update(users)
      .set({ sessionEpoch: sql`${users.sessionEpoch} + 1` })
      .where(eq(users.id, user.id))
      .run();
    const caller = callerOf(request, env.TRUST_PROXY);
    ctx.monitoring.event({ userId: user.id, type: "logout", detail: "everywhere", ...caller });
    request.session.delete();
    return reply.code(204).send();
  });

  // POST with the custom header, so that a link on another site cannot sign the user out.
  app.post("/auth/logout", async (request, reply) => {
    if (request.headers["x-requested-with"] !== "mcpberth") {
      return reply.code(403).send({ error: "Missing X-Requested-With header" });
    }
    const userId = request.session.get("userId");
    if (userId) {
      const user = db.select().from(users).where(eq(users.id, userId)).get();
      const caller = callerOf(request, env.TRUST_PROXY);
      if (user) ctx.monitoring.event({ userId, type: "logout", ...caller });
    }
    request.session.delete();
    return reply.code(204).send();
  });
}
