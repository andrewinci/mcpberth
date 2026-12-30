import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { login, startApp, startOidc, type TestApp } from "./helpers.js";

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

const anything = z.looseObject({});
interface Entry {
  uri: string;
  frontmatter: { name: string; description: string };
  resources: { uri: string; digest: string; size: number }[];
}

async function connect(name: string) {
  Object.assign(provider.user, { sub: name, email: `${name}@example.com`, name });
  const user = await login(server);
  const { body: token } = await user.request("/api/tokens", "POST", { name: "t" });
  const client = new Client(
    { name: "test", version: "1" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token.token}` } },
    }),
  );
  const list = async () =>
    (
      (await client.request({ method: "skills/list", params: {} }, anything)) as unknown as {
        skills: Entry[];
      }
    ).skills;
  return { user, client, list, token };
}

describe("skills extension", () => {
  it("serves each user's own skills, verifiable, over MCP 2026-07-28", async () => {
    const alice = await connect("alice");
    const bob = await connect("bob");
    expect(alice.client.getServerCapabilities()?.extensions).toHaveProperty(
      "io.modelcontextprotocol/skills",
    );
    expect(await alice.list()).toEqual([]);

    const description = 'Says "hello": --- & more';
    await alice.user.request("/api/skills", "POST", {
      name: "greet--me-",
      description,
      instructions: "Say hello.",
    });
    const [skill] = await alice.list();
    expect(skill).toMatchObject({
      uri: "skill://greet-me/SKILL.md",
      frontmatter: { name: "greet-me", description: 'Says "hello": — & more' },
    });
    const { contents } = await alice.client.readResource({ uri: skill!.uri });
    const text = (contents[0] as { text: string }).text;
    expect(text).toContain("Say hello.");
    expect(skill!.resources).toEqual([
      {
        uri: skill!.uri,
        size: Buffer.byteLength(text),
        digest: `sha256:${createHash("sha256").update(text).digest("hex")}`,
      },
    ]);
    const got = await alice.client.request(
      { method: "skills/get", params: { uri: skill!.uri } },
      anything,
    );
    expect(got).toHaveProperty("skill.uri", skill!.uri);

    await expect(alice.client.listResources()).resolves.toHaveProperty("resources");

    expect(await bob.list()).toEqual([]);
    await expect(bob.client.readResource({ uri: skill!.uri })).rejects.toThrow();

    // The tool and prompt remain for clients that cannot load skills.
    const tools = await alice.client.listTools();
    expect(tools.tools.map((t) => t.name)).toContain("skills__load");
    const loaded = await alice.client.callTool({
      name: "skills__load",
      arguments: { name: "greet--me-" },
    });
    expect(loaded.content).toEqual([{ type: "text", text: "Say hello." }]);
    expect((await alice.client.listPrompts()).prompts).toHaveLength(1);

    const { body: activity } = await alice.user.request("/api/activity");
    expect(JSON.stringify(activity)).toContain("skill:greet--me-");

    await alice.user.request(`/api/tokens/${alice.token.id}`, "DELETE");
    await expect(alice.list()).rejects.toThrow();
    await alice.client.close();
    await bob.client.close();
  });
});
