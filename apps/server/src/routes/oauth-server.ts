import { consentSchema, type ConsentRequest } from "@mcpberth/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { RateLimiter } from "../mcp/rate-limit.js";
import { ACCESS_TOKEN_SECONDS, OAuthError } from "../services/oauth-server.js";
import { currentUser } from "./auth.js";

const registration = z.object({
  client_name: z.string().trim().max(100).optional(),
  redirect_uris: z.array(z.string().max(1000)).min(1).max(12),
  token_endpoint_auth_method: z
    .enum(["none", "client_secret_post", "client_secret_basic"])
    .optional(),
});

const authorization = z.object({
  response_type: z.literal("code"),
  code_challenge: z.string().min(43).max(128),
  code_challenge_method: z.literal("S256"),
  state: z.string().max(2000).optional(),
  resource: z.string().optional(),
});

/** Makes mcpberth an OAuth 2.1 authorization server for MCP apps that cannot send a token. */
export function oauthServerRoutes(app: FastifyInstance, ctx: AppContext) {
  const { env, oauth, sessions } = ctx;
  const issuer = env.BASE_URL;
  const registrations = new RateLimiter(20);

  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_request, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))),
  );

  app.setErrorHandler<Error & { statusCode?: number }>((error, request, reply) => {
    if (error instanceof OAuthError) {
      request.log.warn({ err: error.message }, "OAuth request refused");
      return reply
        .code(error.statusCode)
        .send({ error: error.code, error_description: error.message });
    }
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error({ err: error }, "request failed");
    return reply.code(status).send({ error: status >= 500 ? "server_error" : error.message });
  });

  const protectedResource = async () => ({
    resource: `${issuer}/mcp`,
    authorization_servers: [issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: ["mcp"],
  });
  app.get("/.well-known/oauth-protected-resource", protectedResource);
  app.get("/.well-known/oauth-protected-resource/mcp", protectedResource);

  app.get("/.well-known/oauth-authorization-server", async () => ({
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: ["mcp"],
    authorization_response_iss_parameter_supported: true,
  }));

  app.post("/oauth/register", async (request, reply) => {
    if (registrations.hit(request.ip)) {
      throw new OAuthError("temporarily_unavailable", "Too many registrations", 429);
    }
    const body = registration.safeParse(request.body);
    if (!body.success) {
      throw new OAuthError("invalid_client_metadata", z.prettifyError(body.error));
    }
    const method = body.data.token_endpoint_auth_method ?? "client_secret_basic";
    const name = body.data.client_name || "Connected app";
    const client = oauth.register({
      name,
      redirectUris: body.data.redirect_uris,
      confidential: method !== "none",
    });
    return reply.code(201).send({
      client_id: client.id,
      client_id_issued_at: Math.floor(client.createdAt / 1000),
      ...(client.clientSecret && {
        client_secret: client.clientSecret,
        client_secret_expires_at: 0,
      }),
      client_name: name,
      redirect_uris: body.data.redirect_uris,
      token_endpoint_auth_method: method,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });
  });

  function redirectBack(uri: string, params: Record<string, string | null | undefined>) {
    const url = new URL(uri);
    for (const [key, value] of Object.entries({ ...params, iss: issuer })) {
      if (value) url.searchParams.set(key, value);
    }
    return url.href;
  }

  app.get<{ Querystring: Record<string, string> }>("/oauth/authorize", async (request, reply) => {
    const { client_id: clientId = "", redirect_uri: redirectUri = "", state } = request.query;
    const client = oauth.client(clientId);
    // Until both check out, errors must be shown here rather than redirected anywhere.
    if (
      !client ||
      !client.redirectUris.includes(redirectUri) ||
      !oauth.redirectAllowed(redirectUri)
    ) {
      return reply
        .code(400)
        .type("text/plain")
        .send("This app is not registered with mcpberth, or its redirect address is not allowed.");
    }
    const query = authorization.safeParse(request.query);
    const resource = query.data?.resource;
    if (!query.success || (resource && resource !== issuer && !resource.startsWith(`${issuer}/`))) {
      const error = query.success ? "invalid_target" : "invalid_request";
      return reply.redirect(redirectBack(redirectUri, { error, state }));
    }
    const id = oauth.createRequest({
      clientId,
      redirectUri,
      state: state ?? null,
      codeChallenge: query.data.code_challenge,
    });
    return reply.redirect(`/consent?request=${id}`);
  });

  function requireUser(request: FastifyRequest, reply: FastifyReply) {
    const user = currentUser(ctx, request);
    if (!user) void reply.code(401).send({ error: "Not logged in" });
    return user;
  }

  const expired = { error: "This request has expired. Start connecting again from the app." };

  app.get<{ Params: { id: string } }>("/api/oauth/requests/:id", async (request, reply) => {
    if (!requireUser(request, reply)) return reply;
    const pending = oauth.request(request.params.id);
    if (!pending) return reply.code(404).send(expired);
    return {
      clientName: oauth.client(pending.clientId)!.name,
      redirectHost: new URL(pending.redirectUri).host,
    } satisfies ConsentRequest;
  });

  app.post<{ Params: { id: string } }>("/api/oauth/requests/:id", async (request, reply) => {
    if (request.headers["x-requested-with"] !== "mcpberth") {
      return reply.code(403).send({ error: "Missing X-Requested-With header" });
    }
    const user = requireUser(request, reply);
    if (!user) return reply;
    const body = consentSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    const decided = oauth.decide(request.params.id, user.id, body.data.approve);
    if (!decided) return reply.code(404).send(expired);
    const { code, request: pending } = decided;
    return {
      redirectTo: redirectBack(pending.redirectUri, {
        state: pending.state,
        ...(code ? { code } : { error: "access_denied" }),
      }),
    };
  });

  /** Client credentials, from either the Authorization header or the form body. */
  function client(request: FastifyRequest, body: Record<string, string>) {
    const basic = /^Basic (.+)$/i.exec(request.headers.authorization ?? "")?.[1];
    if (!basic) return oauth.authenticateClient(body.client_id ?? "", body.client_secret);
    const [id = "", secret = ""] = Buffer.from(basic, "base64")
      .toString()
      .split(":")
      .map(decodeURIComponent);
    return oauth.authenticateClient(id, secret);
  }

  const form = (value: unknown) => {
    const result = z.record(z.string(), z.string()).safeParse(value);
    if (!result.success) throw new OAuthError("invalid_request", "Expected a form body");
    return result.data;
  };

  app.post("/oauth/token", async (request, reply) => {
    const body = form(request.body);
    const app = client(request, body);
    let issued;
    if (body.grant_type === "authorization_code") {
      issued = oauth.exchangeCode(app, {
        code: body.code ?? "",
        redirectUri: body.redirect_uri ?? "",
        codeVerifier: body.code_verifier ?? "",
      });
    } else if (body.grant_type === "refresh_token") {
      issued = oauth.refresh(app, body.refresh_token ?? "");
    } else {
      throw new OAuthError("unsupported_grant_type", "Unsupported grant type");
    }
    return reply.header("cache-control", "no-store").send({
      access_token: issued.access,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_SECONDS,
      refresh_token: issued.refresh,
      scope: "mcp",
    });
  });

  app.post("/oauth/revoke", async (request, reply) => {
    const body = form(request.body);
    const id = oauth.revoke(client(request, body), body.token ?? "");
    if (id) sessions.closeToken(id);
    return reply.code(200).send({});
  });
}
