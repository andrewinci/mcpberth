import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { whatsapp } from "../src/connectors/whatsapp.js";
import type { FileResult, InstallContext } from "../src/connectors/types.js";
import { installSecrets } from "../src/db/schema.js";
import { fileContent } from "../src/mcp/aggregator.js";
import { login, startApp, startOidc, type TestApp } from "./helpers.js";

type Listener = (data: never) => void;

const mock = vi.hoisted(() => ({
  download: [] as Buffer[],
  socket: undefined as unknown as {
    emit(event: string, data: object): void;
    sent: unknown[];
    loggedOut: boolean;
  },
}));

vi.mock("baileys", async (original) => ({
  ...(await original<typeof import("baileys")>()),
  downloadMediaMessage: async () =>
    (async function* () {
      yield* mock.download;
    })(),
  makeWASocket: ({ auth }: { auth: { creds: object } }) => {
    const listeners = new Map<string, Listener[]>();
    const socket = {
      authState: auth,
      sent: [] as unknown[],
      loggedOut: false,
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      ev: {
        on(event: string, listener: Listener) {
          listeners.set(event, [...(listeners.get(event) ?? []), listener]);
        },
      },
      emit(event: string, data: object) {
        for (const listener of listeners.get(event) ?? []) listener(data as never);
      },
      async connect() {},
      async destroy() {},
      async waitForConnectionUpdate() {},
      async requestPairingCode() {
        return "ABCD1234";
      },
      async sendMessage(jid: string, content: { text: string }) {
        socket.sent.push([jid, content]);
        return {
          key: { id: "sent", remoteJid: jid, fromMe: true },
          message: { conversation: content.text },
          messageTimestamp: 200,
        };
      },
      async readMessages() {},
      async logout() {
        socket.loggedOut = true;
      },
    };
    mock.socket = socket;
    return socket;
  },
}));

let provider: Awaited<ReturnType<typeof startOidc>>;
let server: TestApp;

beforeAll(async () => {
  provider = await startOidc();
  server = await startApp(provider.oidc.issuer.url!);
});

afterAll(async () => {
  await server.app.close();
  await provider.oidc.stop();
});

const ann = "441111111111@s.whatsapp.net";
const bob = "442222222222@s.whatsapp.net";
const message = (id: string, remoteJid: string, text: string, extra: object = {}) => ({
  key: { id, remoteJid, fromMe: false },
  pushName: "Ann",
  message: { conversation: text },
  messageTimestamp: 100,
  ...extra,
});

describe("WhatsApp", () => {
  it("links with a code, stores messages encrypted and forgets them on disconnect", async () => {
    const user = await login(server);
    const { body } = await user.request("/api/installs", "POST", { connectorId: "whatsapp" });
    expect(body).toMatchObject({ status: "disconnected", connected: false });
    expect(body.tools.filter((t: { enabled: boolean }) => !t.enabled)).toHaveLength(2);
    const path = `/api/installs/${body.id}`;
    const step = (input: object) => user.request(`${path}/sign-in`, "POST", input);

    expect((await step({ confirm: true })).status).toBe(400);
    expect((await step({ phone: "+441234567890" })).body).toEqual({
      step: "link_required",
      linkCode: "ABCD1234",
    });
    const socket = mock.socket;
    socket.emit("connection.update", { connection: "open" });
    expect((await step({ confirm: true })).body.step).toBe("connected");

    socket.emit("messages.upsert", { messages: [message("m1", ann, "secret plans")] });
    await vi.waitFor(() =>
      expect(
        server.db
          .select()
          .from(installSecrets)
          .all()
          .map((row) => row.key),
      ).toContain(`wa:chat:${ann}`),
    );
    expect(JSON.stringify(server.db.select().from(installSecrets).all())).not.toContain(
      "secret plans",
    );
    expect(JSON.stringify((await user.request(path)).body)).not.toContain("secret plans");

    await user.request(path, "DELETE");
    expect(socket.loggedOut).toBe(true);
    expect(server.db.select().from(installSecrets).all()).toEqual([]);
  });

  it("reads, searches and sends only in allowed chats, and follows deletions", async () => {
    const secrets = new Map<string, string>();
    const ctx: InstallContext = {
      installId: "tools",
      config: { allowed_chats: "+44 1111 111111" },
      getSecret: (key) => secrets.get(key),
      setSecret: (key, value) =>
        void (value === null ? secrets.delete(key) : secrets.set(key, value)),
      listSecrets: () => [...secrets.keys()],
      fetch,
      signal: AbortSignal.timeout(5_000),
    };
    const run = (name: string, input: object) => {
      const tool = whatsapp.tools(ctx).find((t) => t.name === name)!;
      return tool.handler(tool.input.parse(input) as never);
    };
    await whatsapp.signIn!.step(ctx, { phone: "+441234567890" });
    mock.socket.emit("connection.update", { connection: "open" });
    mock.socket.emit("messages.upsert", {
      messages: [
        message("m1", ann, "lunch?"),
        message("m2", bob, "lunch tomorrow"),
        message("m3", ann, "gone", { ephemeralDuration: 1 }),
        message("m4", ann, "once", { message: { viewOnceMessage: { message: {} } } }),
      ],
    });

    await vi.waitFor(async () =>
      expect(await run("list_chats", {})).toMatchObject([{ chatId: ann, name: "Ann", unread: 1 }]),
    );
    expect(await run("search_messages", { query: "LUNCH" })).toMatchObject([{ messageId: "m1" }]);
    await expect(run("read_messages", { chat: bob })).rejects.toThrow("allowed chats");
    await expect(run("send_message", { chat: bob, text: "hi" })).rejects.toThrow("allowed chats");
    expect(mock.socket.sent).toEqual([]);

    await run("send_message", { chat: "+441111111111", text: "yes" });
    expect(await run("read_messages", { chat: ann })).toMatchObject([
      { text: "lunch?" },
      { text: "yes", from: "me" },
    ]);

    mock.socket.emit("messages.delete", { keys: [{ id: "m1", remoteJid: ann }] });
    await vi.waitFor(async () =>
      expect(await run("read_messages", { chat: ann })).toMatchObject([{ text: "yes" }]),
    );

    const documentMessage = {
      fileName: "bill.pdf",
      mimetype: "application/pdf",
      fileLength: 4,
      mediaKey: Buffer.alloc(32, 7),
      directPath: "/v/file",
    };
    mock.socket.emit("messages.upsert", {
      messages: [message("f1", ann, "", { message: { documentMessage } })],
    });
    await vi.waitFor(async () =>
      expect(await run("read_messages", { chat: ann })).toContainEqual(
        expect.objectContaining({
          text: "[document] bill.pdf",
          file: { name: "bill.pdf", mimeType: "application/pdf", size: 4 },
        }),
      ),
    );
    mock.download = [Buffer.from("%PDF")];
    const file = (await run("download_file", { chat: ann, messageId: "f1" })) as FileResult;
    expect(fileContent(file)[1]).toEqual({
      type: "resource",
      resource: { uri: "file:///bill.pdf", mimeType: "application/pdf", blob: "JVBERg==" },
    });
    // More arrives than the sender declared.
    mock.download = [Buffer.alloc(3_000_000), Buffer.alloc(3_000_000)];
    await expect(run("download_file", { chat: ann, messageId: "f1" })).rejects.toThrow("larger");
    await expect(run("download_file", { chat: bob, messageId: "f1" })).rejects.toThrow("allowed");

    // Removed from the phone's linked devices.
    mock.socket.emit("connection.update", {
      connection: "close",
      lastDisconnect: { error: { output: { statusCode: 401 } } },
    });
    expect([...secrets.keys()]).toEqual([]);
    await expect(run("list_chats", {})).rejects.toThrow("disconnected");
  });
});
