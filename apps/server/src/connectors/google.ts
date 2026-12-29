import { type Connector, ConnectorError, type InstallContext } from "./types.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/";

const RECONNECT =
  "This Google account is disconnected. Open mcpberth and click Connect on this install.";

const accessTokens = new Map<string, { token: string; refresh: string; expiresAt: number }>();

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

function credentials(ctx: InstallContext) {
  if (!ctx.oauthClient) {
    throw new ConnectorError("Google connectors are not configured on this mcpberth server.");
  }
  return { client_id: ctx.oauthClient.clientId, client_secret: ctx.oauthClient.clientSecret };
}

/** A refresh token only works with the client that issued it. */
function refreshToken(ctx: InstallContext): string | undefined {
  const token = ctx.getSecret("refresh_token");
  if (!token) return undefined;
  return ctx.getSecret("oauth_client_id") === credentials(ctx).client_id ? token : undefined;
}

async function tokenRequest(ctx: InstallContext, params: Record<string, string>) {
  const response = await ctx.fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ ...credentials(ctx), ...params }),
    signal: ctx.signal,
  });
  return (await response.json().catch(() => ({}))) as TokenResponse;
}

async function accessToken(ctx: InstallContext): Promise<string> {
  const refresh = refreshToken(ctx);
  if (!refresh) throw new ConnectorError(RECONNECT);
  const cached = accessTokens.get(ctx.installId);
  if (cached && cached.refresh === refresh && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }
  const result = await tokenRequest(ctx, { grant_type: "refresh_token", refresh_token: refresh });
  if (result.error === "invalid_grant") {
    ctx.setSecret("refresh_token", null);
    accessTokens.delete(ctx.installId);
    throw new ConnectorError(RECONNECT);
  }
  if (!result.access_token) {
    throw new ConnectorError(`Google token refresh failed: ${result.error ?? "unknown error"}`);
  }
  accessTokens.set(ctx.installId, {
    token: result.access_token,
    refresh,
    expiresAt: Date.now() + (result.expires_in ?? 3600) * 1000,
  });
  return result.access_token;
}

export interface GoogleRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as is, instead of `body`. */
  raw?: { contentType: string; body: string };
  /** Return the response text rather than parsing it as JSON. */
  text?: boolean;
}

export async function googleFetch<T>(
  ctx: InstallContext,
  endpoint: string,
  options: GoogleRequest = {},
  retry = true,
): Promise<T> {
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    for (const item of [value].flat()) {
      if (item !== undefined) url.searchParams.append(key, item);
    }
  }
  const contentType = options.raw?.contentType ?? (options.body ? "application/json" : undefined);
  const response = await ctx.fetch(url, {
    method: options.method ?? "GET",
    headers: {
      authorization: `Bearer ${await accessToken(ctx)}`,
      ...(contentType && { "content-type": contentType }),
    },
    body: options.raw?.body ?? (options.body ? JSON.stringify(options.body) : undefined),
    signal: ctx.signal,
  });
  if (response.status === 401 && retry) {
    accessTokens.delete(ctx.installId);
    return googleFetch<T>(ctx, endpoint, options, false);
  }
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new ConnectorError(
      `Google API error ${response.status}: ${error.error?.message ?? response.statusText}`,
    );
  }
  if (response.status === 204) return undefined as T;
  return (options.text ? await response.text() : await response.json()) as T;
}

/** The OAuth flow shared by Google connectors. `scopes` are the suffixes of Google's scope URLs. */
export function googleOAuth(scopes: string[]): NonNullable<Connector["oauth"]> {
  const wanted = scopes.map((scope) => SCOPE + scope);
  return {
    provider: "google",
    secretKeys: ["refresh_token", "oauth_client_id"],
    authorize(ctx, { redirectUri, state, codeChallenge }) {
      const url = new URL(AUTH_URL);
      url.search = new URLSearchParams({
        client_id: credentials(ctx).client_id,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: wanted.join(" "),
        access_type: "offline",
        prompt: "consent",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      }).toString();
      return url;
    },
    async callback(ctx, { code, redirectUri, codeVerifier }) {
      const result = await tokenRequest(ctx, {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      });
      if (!result.refresh_token) {
        throw new ConnectorError(
          `Google did not return a refresh token: ${result.error_description ?? result.error ?? "unknown error"}`,
        );
      }
      // Google's consent screen lets people untick permissions.
      const granted = result.scope?.split(" ");
      if (granted && wanted.some((scope) => !granted.includes(scope))) {
        throw new ConnectorError("Not all requested permissions were granted");
      }
      accessTokens.delete(ctx.installId);
      return {
        refresh_token: result.refresh_token,
        oauth_client_id: credentials(ctx).client_id,
      };
    },
    status: (ctx) => (refreshToken(ctx) ? "connected" : "disconnected"),
  };
}
