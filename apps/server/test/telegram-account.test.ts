import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { login, startApp, startOidc, type TestApp } from "./helpers.js";

const mock = vi.hoisted(() => ({ sent: [] as unknown[], loggedOut: 0 }));

vi.mock("@mtcute/node", () => {
  class RpcError extends Error {
    constructor(
      readonly code: number,
      readonly text: string,
    ) {
      super(text);
    }
  }
  class MemoryStorage {}
  const me = { id: 1, displayName: "Me", username: null };
  const ann = { id: 2, displayName: "Ann", username: "ann" };
  const message = { id: 9, date: new Date(0), text: "hi", isOutgoing: false, sender: ann };
  class TelegramClient {
    async sendCode() {
      return { phoneCodeHash: "hash" };
    }
    async signIn() {
      throw new RpcError(401, "SESSION_PASSWORD_NEEDED");
    }
    async checkPassword({ password }: { password: string }) {
      if (password !== "right") throw new RpcError(400, "PASSWORD_HASH_INVALID");
    }
    async exportSession() {
      return "session-string";
    }
    async importSession() {}
    async getPeer(id: number) {
      return id === ann.id ? ann : me;
    }
    async getHistory() {
      return [{ ...message, chat: ann }];
    }
    async sendText(...args: unknown[]) {
      mock.sent.push(args);
      return { id: 10 };
    }
    async logOut() {
      mock.loggedOut++;
    }
    async destroy() {}
  }
  return { MemoryStorage, TelegramClient };
});

let provider: Awaited<ReturnType<typeof startOidc>>;
let server: TestApp;

beforeAll(async () => {
  provider = await startOidc();
  server = await startApp(provider.oidc.issuer.url!, {
    env: { TELEGRAM_API_ID: "123", TELEGRAM_API_HASH: "abc" },
  });
});

afterAll(async () => {
  await server.app.close();
  await provider.oidc.stop();
});

describe("Telegram account", () => {
  it("signs in with phone, code and password, and never returns the session", async () => {
    const user = await login(server);
    const { body } = await user.request("/api/installs", "POST", {
      connectorId: "telegram-account",
    });
    expect(body).toMatchObject({ status: "disconnected", connected: false });
    expect(body.tools.filter((t: { enabled: boolean }) => !t.enabled)).toHaveLength(2);
    const path = `/api/installs/${body.id}`;
    const step = (input: object) => user.request(`${path}/sign-in`, "POST", input);

    expect((await step({ code: "1" })).status).toBe(400);
    expect((await step({ phone: "+441234567890" })).body.step).toBe("code_required");
    expect((await step({ code: "12345" })).body.step).toBe("password_required");
    expect((await step({ password: "wrong" })).body.error).toContain("PASSWORD_HASH_INVALID");
    expect((await step({ password: "right" })).body.step).toBe("connected");

    const detail = await user.request(path);
    expect(detail.body).toMatchObject({ status: "connected", connected: true });
    expect(JSON.stringify(detail.body)).not.toContain("session-string");

    await user.request(path, "DELETE");
    expect(mock.loggedOut).toBe(1);
  });

  it("is unavailable without the app credentials", async () => {
    const bare = await startApp(provider.oidc.issuer.url!);
    const user = await login(bare);
    const refused = await user.request("/api/installs", "POST", {
      connectorId: "telegram-account",
    });
    expect(refused.body.error).toContain("TELEGRAM_API_ID and TELEGRAM_API_HASH");
    await bare.app.close();
  });
});
