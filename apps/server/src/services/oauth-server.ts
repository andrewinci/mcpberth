import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, count, eq, isNull, lt, notInArray, sql } from "drizzle-orm";
import { generateToken, sha256 } from "../crypto.js";
import type { Db } from "../db/index.js";
import { oauthClients, oauthCodes, oauthRequests, tokens } from "../db/schema.js";

export const ACCESS_TOKEN_SECONDS = 3600;
const REQUEST_MS = 10 * 60_000;
const CODE_MS = 60_000;
const UNUSED_CLIENT_MS = 86_400_000;
const MAX_CLIENTS = 1000;

/** Where Google sends the user back after consent, for Gemini. */
const REDIRECT_HOSTS = [
  "oauth-redirect.googleusercontent.com",
  "oauth-redirect-sandbox.googleusercontent.com",
  "oauth-redirect-test.googleusercontent.com",
];
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

/** An error in the shape the token and registration endpoints must return. */
export class OAuthError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}

export type OAuthClientRow = typeof oauthClients.$inferSelect;

const secret = () => randomBytes(32).toString("base64url");

const sameHash = (a: string, b: string) => timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class OAuthServer {
  private readonly hosts: Set<string>;

  constructor(
    private readonly db: Db,
    extraHosts: string[],
  ) {
    this.hosts = new Set([...REDIRECT_HOSTS, ...extraHosts]);
  }

  /**
   * Anyone can register, so where codes may be sent is what stops a stranger's app from posing
   * as one the user trusts.
   */
  redirectAllowed(uri: string): boolean {
    let url: URL;
    try {
      url = new URL(uri);
    } catch {
      return false;
    }
    if (url.hash || url.username || url.password) return false;
    if (LOOPBACK.includes(url.hostname)) return ["http:", "https:"].includes(url.protocol);
    return url.protocol === "https:" && this.hosts.has(url.host);
  }

  register(input: { name: string; redirectUris: string[]; confidential: boolean }) {
    const rejected = input.redirectUris.find((uri) => !this.redirectAllowed(uri));
    if (rejected !== undefined) {
      throw new OAuthError("invalid_redirect_uri", `Redirect URI not allowed: ${rejected}`);
    }
    const now = Date.now();
    // Drop registrations that never led to a connection.
    this.db
      .delete(oauthClients)
      .where(
        and(
          lt(oauthClients.createdAt, now - UNUSED_CLIENT_MS),
          notInArray(
            oauthClients.id,
            this.db
              .select({ id: sql<string>`${tokens.clientId}` })
              .from(tokens)
              .where(and(sql`${tokens.clientId} is not null`, isNull(tokens.revokedAt))),
          ),
        ),
      )
      .run();
    if (this.db.select({ n: count() }).from(oauthClients).get()!.n >= MAX_CLIENTS) {
      throw new OAuthError("temporarily_unavailable", "Too many registrations", 503);
    }
    const id = randomUUID();
    const clientSecret = input.confidential ? secret() : undefined;
    this.db
      .insert(oauthClients)
      .values({
        id,
        name: input.name,
        secretHash: clientSecret ? sha256(clientSecret) : null,
        redirectUris: input.redirectUris,
        createdAt: now,
      })
      .run();
    return { id, clientSecret, createdAt: now };
  }

  client(id: string): OAuthClientRow | undefined {
    return this.db.select().from(oauthClients).where(eq(oauthClients.id, id)).get();
  }

  authenticateClient(id: string, clientSecret: string | undefined): OAuthClientRow {
    const client = this.client(id);
    const valid =
      client &&
      (client.secretHash === null ||
        (clientSecret !== undefined && sameHash(sha256(clientSecret), client.secretHash)));
    if (!valid) throw new OAuthError("invalid_client", "Unknown client or wrong secret", 401);
    return client;
  }

  createRequest(input: Omit<typeof oauthRequests.$inferInsert, "id" | "expiresAt">): string {
    const id = secret();
    this.db.delete(oauthRequests).where(lt(oauthRequests.expiresAt, Date.now())).run();
    this.db
      .insert(oauthRequests)
      .values({ ...input, id, expiresAt: Date.now() + REQUEST_MS })
      .run();
    return id;
  }

  request(id: string) {
    const row = this.db.select().from(oauthRequests).where(eq(oauthRequests.id, id)).get();
    return row && row.expiresAt > Date.now() ? row : undefined;
  }

  /** Consumes the request. Returns an authorization code when the user approved. */
  decide(requestId: string, userId: string, approve: boolean) {
    const request = this.request(requestId);
    if (!request) return undefined;
    this.db.delete(oauthRequests).where(eq(oauthRequests.id, requestId)).run();
    if (!approve) return { request, code: undefined };
    const code = secret();
    this.db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, Date.now())).run();
    this.db
      .insert(oauthCodes)
      .values({
        codeHash: sha256(code),
        clientId: request.clientId,
        userId,
        redirectUri: request.redirectUri,
        codeChallenge: request.codeChallenge,
        expiresAt: Date.now() + CODE_MS,
      })
      .run();
    return { request, code };
  }

  exchangeCode(
    client: OAuthClientRow,
    input: { code: string; redirectUri: string; codeVerifier: string },
  ) {
    const codeHash = sha256(input.code);
    const row = this.db.select().from(oauthCodes).where(eq(oauthCodes.codeHash, codeHash)).get();
    // Single use, whether or not the rest of the exchange succeeds.
    this.db.delete(oauthCodes).where(eq(oauthCodes.codeHash, codeHash)).run();
    const challenge = Buffer.from(sha256(input.codeVerifier), "hex").toString("base64url");
    if (
      !row ||
      row.expiresAt <= Date.now() ||
      row.clientId !== client.id ||
      row.redirectUri !== input.redirectUri ||
      row.codeChallenge !== challenge
    ) {
      throw new OAuthError("invalid_grant", "Invalid or expired authorization code");
    }
    // Connecting the same app again replaces its earlier connection.
    this.db
      .update(tokens)
      .set({ revokedAt: Date.now() })
      .where(
        and(
          eq(tokens.userId, row.userId),
          eq(tokens.clientId, client.id),
          isNull(tokens.revokedAt),
        ),
      )
      .run();
    const access = generateToken();
    const refresh = secret();
    this.db
      .insert(tokens)
      .values({
        id: randomUUID(),
        userId: row.userId,
        clientId: client.id,
        name: client.name,
        tokenHash: sha256(access),
        prefix: access.slice(0, 8),
        refreshHash: sha256(refresh),
        createdAt: Date.now(),
        expiresAt: Date.now() + ACCESS_TOKEN_SECONDS * 1000,
      })
      .run();
    return { access, refresh };
  }

  refresh(client: OAuthClientRow, refreshToken: string) {
    const row = this.db
      .select()
      .from(tokens)
      .where(and(eq(tokens.refreshHash, sha256(refreshToken)), isNull(tokens.revokedAt)))
      .get();
    if (!row || row.clientId !== client.id) {
      throw new OAuthError("invalid_grant", "Invalid refresh token");
    }
    const access = generateToken();
    // Public clients get a new refresh token each time. Clients with a secret keep theirs, which
    // Google requires to keep an account linked.
    const refresh = client.secretHash ? refreshToken : secret();
    this.db
      .update(tokens)
      .set({
        tokenHash: sha256(access),
        refreshHash: sha256(refresh),
        expiresAt: Date.now() + ACCESS_TOKEN_SECONDS * 1000,
      })
      .where(eq(tokens.id, row.id))
      .run();
    return { access, refresh };
  }

  /** Ends the connection that the access or refresh token belongs to. Returns its id. */
  revoke(client: OAuthClientRow, token: string): string | undefined {
    const hash = sha256(token);
    const row = this.db
      .select()
      .from(tokens)
      .where(
        and(
          eq(tokens.clientId, client.id),
          sql`(${tokens.tokenHash} = ${hash} or ${tokens.refreshHash} = ${hash})`,
        ),
      )
      .get();
    if (!row) return undefined;
    this.db.update(tokens).set({ revokedAt: Date.now() }).where(eq(tokens.id, row.id)).run();
    return row.id;
  }
}
