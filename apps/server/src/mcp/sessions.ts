import type { McpHttpHandler } from "@modelcontextprotocol/server";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const MAX_SESSIONS_PER_TOKEN = 20;

export interface McpSession {
  userId: string;
  tokenId: string;
  server: Server;
  transport: StreamableHTTPServerTransport | SSEServerTransport;
}

export class Sessions {
  private readonly sessions = new Map<string, McpSession>();

  // 2026-07-28 has no sessions, but its change subscriptions stay open and must end with the token.
  private readonly handlers = new Map<string, { userId: string; handler: McpHttpHandler }>();

  /** The handler serving one token's 2026-07-28 requests. */
  handler(userId: string, tokenId: string, create: () => McpHttpHandler): McpHttpHandler {
    let found = this.handlers.get(tokenId);
    if (!found) {
      found = { userId, handler: create() };
      this.handlers.set(tokenId, found);
    }
    return found.handler;
  }

  get size() {
    return this.sessions.size;
  }

  add(id: string, session: McpSession) {
    const own = [...this.sessions].filter(([, s]) => s.tokenId === session.tokenId);
    // Clients that never DELETE their session would otherwise accumulate forever.
    if (own.length >= MAX_SESSIONS_PER_TOKEN) this.close(own[0]![0]);
    this.sessions.set(id, session);
  }

  /** Sessions are only visible to the token that created them. */
  get(id: string, tokenId: string): McpSession | undefined {
    const session = this.sessions.get(id);
    return session?.tokenId === tokenId ? session : undefined;
  }

  remove(id: string) {
    this.sessions.delete(id);
  }

  close(id: string) {
    const session = this.sessions.get(id);
    if (!session) return;
    this.sessions.delete(id);
    void session.server.close().catch(() => {});
  }

  closeToken(tokenId: string) {
    void this.handlers
      .get(tokenId)
      ?.handler.close()
      .catch(() => {});
    this.handlers.delete(tokenId);
    for (const [id, session] of this.sessions) {
      if (session.tokenId === tokenId) this.close(id);
    }
  }

  closeAll() {
    for (const tokenId of [...this.handlers.keys()]) this.closeToken(tokenId);
    for (const id of [...this.sessions.keys()]) this.close(id);
  }

  toolsChanged(userId: string) {
    for (const { userId: owner, handler } of this.handlers.values()) {
      if (owner !== userId) continue;
      handler.notify.toolsChanged();
      handler.notify.promptsChanged();
      handler.notify.resourcesChanged();
    }
    for (const session of this.sessions.values()) {
      if (session.userId !== userId) continue;
      void session.server.sendToolListChanged().catch(() => {});
      void session.server.sendPromptListChanged().catch(() => {});
    }
  }
}
