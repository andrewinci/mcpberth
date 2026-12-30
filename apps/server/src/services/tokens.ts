import { randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { generateToken, sha256 } from "../crypto.js";
import type { Db } from "../db/index.js";
import { tokens, users } from "../db/schema.js";

export class Tokens {
  constructor(private readonly db: Db) {}

  list(userId: string) {
    return this.db
      .select({
        id: tokens.id,
        name: tokens.name,
        prefix: tokens.prefix,
        createdAt: tokens.createdAt,
        lastUsedAt: tokens.lastUsedAt,
        expiresAt: tokens.expiresAt,
      })
      .from(tokens)
      .where(and(eq(tokens.userId, userId), isNull(tokens.revokedAt)))
      .orderBy(desc(tokens.createdAt))
      .all();
  }

  create(userId: string, name: string, expiresInDays: number | null) {
    const token = generateToken();
    const row = {
      id: randomUUID(),
      name,
      prefix: token.slice(0, 8),
      createdAt: Date.now(),
      lastUsedAt: null,
      expiresAt: expiresInDays === null ? null : Date.now() + expiresInDays * 86_400_000,
    };
    this.db
      .insert(tokens)
      .values({ ...row, userId, tokenHash: sha256(token) })
      .run();
    return { ...row, token };
  }

  revoke(userId: string, id: string): boolean {
    return (
      this.db
        .update(tokens)
        .set({ revokedAt: Date.now() })
        .where(and(eq(tokens.id, id), eq(tokens.userId, userId), isNull(tokens.revokedAt)))
        .run().changes > 0
    );
  }

  authenticate(token: string) {
    const hash = sha256(token);
    const found = this.db
      .select({ token: tokens, user: users })
      .from(tokens)
      .innerJoin(users, eq(users.id, tokens.userId))
      .where(and(eq(tokens.tokenHash, hash), isNull(tokens.revokedAt)))
      .get();
    if (!found || !timingSafeEqual(Buffer.from(found.token.tokenHash), Buffer.from(hash))) {
      return undefined;
    }
    const now = Date.now();
    if (found.token.expiresAt !== null && found.token.expiresAt <= now) return undefined;
    if (!found.token.lastUsedAt || now - found.token.lastUsedAt >= 60_000) {
      this.db.update(tokens).set({ lastUsedAt: now }).where(eq(tokens.id, found.token.id)).run();
    }
    return {
      tokenId: found.token.id,
      tokenName: found.token.name,
      userId: found.token.userId,
      user: found.user,
    };
  }
}
