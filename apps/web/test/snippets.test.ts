import { expect, it } from "vitest";
import { snippets } from "../src/snippets";

it("fills the token and Cloudflare headers into every client config", () => {
  const all = snippets({
    baseUrl: "https://mcp.example.com",
    token: "mb_abc",
    access: { clientId: "id.access", clientSecret: "shh" },
  });
  for (const blocks of Object.values(all)) {
    const text = blocks.map((block) => block.text).join("\n");
    expect(text).toContain("Bearer mb_abc");
    expect(text).toContain("shh");
  }
  expect(all.OpenCode[0]!.text).toContain("--header 'Authorization=Bearer mb_abc'");
  expect(all["Claude Desktop"][0]!.text).not.toContain("--allow-http");
});

it("omits Cloudflare headers by default and allows plain http off localhost", () => {
  const all = snippets({ baseUrl: "http://box.lan:8080", token: "t" });
  expect(JSON.stringify(all)).not.toContain("CF-Access");
  expect(all["Claude Desktop"][0]!.text).toContain("--allow-http");
});
