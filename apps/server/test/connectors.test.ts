import { describe, expect, it } from "vitest";
import { gmail, mimeMessage, readMessage } from "../src/connectors/gmail.js";
import { searchQuery } from "../src/connectors/google-drive.js";
import { opencode, transcript } from "../src/connectors/opencode.js";
import { connectors } from "../src/connectors/registry.js";
import { telegram } from "../src/connectors/telegram.js";
import type { InstallContext } from "../src/connectors/types.js";

function context(overrides: Partial<InstallContext> = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const secrets: Record<string, string> = { password: "pw" };
  const ctx: InstallContext = {
    installId: "test",
    config: {},
    getSecret: (key) => secrets[key],
    setSecret: () => {},
    listSecrets: () => Object.keys(secrets),
    signal: AbortSignal.timeout(5_000),
    fetch: async (input, init) => {
      calls.push({ url: String(input), init });
      return Response.json({ data: [] });
    },
    ...overrides,
  };
  return { ctx, calls };
}

const run = (connector: typeof opencode, ctx: InstallContext, name: string, input: object) => {
  const tool = connector.tools(ctx).find((t) => t.name === name)!;
  return tool.handler(tool.input.parse(input) as never);
};

it("gives every tool a unique, valid name", () => {
  for (const connector of connectors.values()) {
    const names = connector.tools(context().ctx).map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[a-z_]{1,40}$/);
  }
});

describe("Gmail", () => {
  it("builds messages that cannot smuggle in headers", () => {
    const email = { to: ["a@example.com"], subject: "Héllo", body: "Hi" };
    const mime = mimeMessage(email, "<id@x>");
    expect(mime).toContain("Subject: =?UTF-8?B?");
    expect(mime).toContain("In-Reply-To: <id@x>");
    expect(mime.split("\r\n\r\n")[1]).toBe(Buffer.from("Hi").toString("base64"));
    const draft = gmail.tools(context().ctx).find((t) => t.name === "create_draft")!;
    for (const bad of [{ subject: "a\r\nBcc: x@evil.com" }, { to: ["a@b.com\nBcc: c@d.com"] }]) {
      expect(draft.input.safeParse({ ...email, ...bad }).success).toBe(false);
    }
  });

  it("reads the text of nested messages, falling back to HTML", () => {
    const part = (mimeType: string, text: string) => ({
      mimeType,
      body: { data: Buffer.from(text).toString("base64url") },
    });
    const message = (parts: object[]) => ({
      id: "1",
      threadId: "1",
      payload: { mimeType: "multipart/alternative", parts },
    });
    expect(
      readMessage(message([part("text/html", "<b>no</b>"), part("text/plain", "yes")])).body,
    ).toBe("yes");
    expect(
      readMessage(message([part("text/html", "<style>x{}</style><p>hi</p>")])).body?.trim(),
    ).toBe("hi");
  });
});

it("escapes Drive search text", () => {
  expect(searchQuery("it's \\")).toBe("trashed = false and fullText contains 'it\\'s \\\\'");
});

describe("OpenCode", () => {
  it("authenticates against the user's server and refuses redirects", async () => {
    const { ctx, calls } = context({ config: { server_url: "http://code.internal:4096/" } });
    await run(opencode, ctx, "list_sessions", {});
    expect(calls[0]!.url).toMatch(/^http:\/\/code\.internal:4096\/api\/session\?/);
    expect(calls[0]!.init).toMatchObject({
      redirect: "error",
      headers: { authorization: `Basic ${Buffer.from("opencode:pw").toString("base64")}` },
    });
  });

  it("requires a plain http server URL", async () => {
    const url = opencode.configSchema.shape.server_url!;
    for (const bad of [
      "",
      "code.internal",
      "file:///etc/passwd",
      "http://user:pw@code.internal",
      "http://code.internal/admin?x=",
      "http://code.internal/admin#",
    ]) {
      expect(url.safeParse(bad).success, bad).toBe(false);
      const { ctx, calls } = context({ config: { server_url: bad } });
      await expect(run(opencode, ctx, "list_projects", {})).rejects.toThrow("server URL");
      expect(calls).toEqual([]);
    }
  });

  it("keeps a transcript short", () => {
    expect(
      transcript([
        { id: "1", type: "user", text: "do it" },
        {
          id: "2",
          type: "assistant",
          content: [
            { type: "reasoning", text: "hmm" },
            { type: "text", text: "done" },
            { type: "tool", name: "shell", state: { status: "completed" } },
          ],
        },
        { id: "3", type: "idle" },
      ]),
    ).toMatchObject([
      { role: "user", text: "do it" },
      { role: "assistant", text: "done", tools: ["shell (completed)"] },
    ]);
  });
});

describe("Telegram", () => {
  const chat = (id: number) => ({ id, type: "private" });
  const reply = {
    ok: true,
    result: [
      { message: { message_id: 1, date: 0, chat: chat(1), text: "mine" } },
      { message: { message_id: 2, date: 0, chat: chat(2), text: "stranger" } },
    ],
  };
  const setup = (fetch: typeof globalThis.fetch) =>
    context({ config: { allowed_chats: "1" }, getSecret: () => "123:abc", fetch });

  it("only reads and writes the allowed chats", async () => {
    const { ctx } = setup(async () => Response.json(reply));
    const messages = await run(telegram, ctx, "list_messages", {});
    expect(messages).toMatchObject([{ chatId: "1", text: "mine" }]);
    await expect(run(telegram, ctx, "send_message", { chatId: "2", text: "x" })).rejects.toThrow(
      "allowed chats",
    );
  });

  it("does not leak the token in errors", async () => {
    const { ctx } = setup(async (input) => {
      throw new Error(`failed to fetch ${String(input)}`);
    });
    await expect(run(telegram, ctx, "list_messages", {})).rejects.toThrow(
      /^Could not reach Telegram$/,
    );
  });
});
