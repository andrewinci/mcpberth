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
    for (const [id, session] of this.sessions) {
      if (session.tokenId === tokenId) this.close(id);
    }
  }

  closeAll() {
    for (const id of [...this.sessions.keys()]) this.close(id);
  }

  toolsChanged(userId: string) {
    for (const session of this.sessions.values()) {
      if (session.userId !== userId) continue;
      void session.server.sendToolListChanged().catch(() => {});
      void session.server.sendPromptListChanged().catch(() => {});
    }
  }
}
