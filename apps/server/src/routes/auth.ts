import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import * as oidc from "openid-client";
import type { AppContext } from "../context.js";
import { users } from "../db/schema.js";
import { isEmailAllowed } from "../env.js";

declare module "@fastify/secure-session" {
  interface SessionData {
    userId: string;
    login: { verifier: string; state: string; nonce: string; expiresAt: number };
  }
}

export function currentUser(ctx: AppContext, request: FastifyRequest) {
  const id = request.session.get("userId");
  const user = id ? ctx.db.select().from(users).where(eq(users.id, id)).get() : undefined;
  if (!user || !isEmailAllowed(ctx.env, user.email)) return undefined;
  request.session.touch();
  return { ...user, isAdmin: ctx.env.ADMIN_EMAILS.includes(user.email.toLowerCase()) };
}

function denied(reply: FastifyReply, message: string) {
  return reply.code(403).type("text/plain").send(`Login failed: ${message}`);
}

export function authRoutes(app: FastifyInstance, ctx: AppContext) {
  const { env, db } = ctx;
  const redirectUri = `${env.BASE_URL}/auth/callback`;
  let discovered: Promise<oidc.Configuration> | undefined;

  // Discovered on first use so that the app starts while the provider is unreachable.
  function provider() {
    discovered ??= oidc
      .discovery(
        new URL(env.OIDC_ISSUER),
        env.OIDC_CLIENT_ID,
        env.OIDC_CLIENT_SECRET,
        undefined,
        env.OIDC_ISSUER.startsWith("http:") ? { execute: [oidc.allowInsecureRequests] } : undefined,
      )
      .catch((error: unknown) => {
        discovered = undefined;
        throw error;
      });
    return discovered;
  }

  app.get("/auth/login", async (request, reply) => {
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

    const issuer = config.serverMetadata().issuer;
    const now = Date.now();
    const profile = {
      email,
      name: typeof claims.name === "string" ? claims.name : null,
      isAdmin: env.ADMIN_EMAILS.includes(email.toLowerCase()),
      lastLoginAt: now,
    };
    db.insert(users)
      .values({
        ...profile,
        id: randomUUID(),
        oidcIssuer: issuer,
        oidcSubject: String(sub),
        createdAt: now,
      })
      .onConflictDoUpdate({ target: [users.oidcIssuer, users.oidcSubject], set: profile })
      .run();
    const user = db
      .select()
      .from(users)
      .where(and(eq(users.oidcIssuer, issuer), eq(users.oidcSubject, String(sub))))
      .get()!;

    request.session.regenerate();
    request.session.set("userId", user.id);
    return reply.redirect("/");
  });

  app.get("/auth/logout", async (request, reply) => {
    request.session.delete();
    return reply.redirect("/");
  });
}
