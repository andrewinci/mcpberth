import { describe, expect, it } from "vitest";
import { confluence, cqlText, textToStorage } from "../src/connectors/confluence.js";
import { adfToText, jira, textToAdf } from "../src/connectors/jira.js";
import { seerr } from "../src/connectors/seerr.js";
import type { Connector, InstallContext } from "../src/connectors/types.js";

type Call = { url: string; init?: RequestInit };

function context(
  config: InstallContext["config"],
  respond: (call: Call) => Response = () => Response.json({}),
) {
  const calls: Call[] = [];
  const ctx: InstallContext = {
    installId: "test",
    config,
    getSecret: () => "token",
    setSecret: () => {},
    listSecrets: () => [],
    signal: AbortSignal.timeout(5_000),
    fetch: async (input, init) => {
      const call = { url: String(input), init };
      calls.push(call);
      return respond(call);
    },
  };
  return { ctx, calls };
}

const run = (connector: Connector, ctx: InstallContext, name: string, input: object) => {
  const tool = connector.tools(ctx).find((t) => t.name === name)!;
  return tool.handler(tool.input.parse(input) as never);
};

const sent = (call: Call) => JSON.parse(call.init!.body as string) as Record<string, unknown>;

const atlassianSite = { site_url: "https://team.atlassian.net/", email: "me@example.com" };

describe("Atlassian", () => {
  it("only sends the token to Atlassian Cloud over https", async () => {
    for (const bad of [
      "http://team.atlassian.net",
      "https://atlassian.net.evil.com",
      "https://evilatlassian.net",
      "https://team.atlassian.net:8443",
      "https://user@team.atlassian.net",
      "https://team.atlassian.net?x=",
    ]) {
      expect(jira.configSchema.shape.site_url!.safeParse(bad).success, bad).toBe(false);
      const { ctx, calls } = context({ ...atlassianSite, site_url: bad });
      await expect(run(jira, ctx, "list_projects", {})).rejects.toThrow("site URL");
      expect(calls).toEqual([]);
    }
  });

  it("authenticates, refuses redirects and explains errors", async () => {
    const { ctx, calls } = context(atlassianSite, () =>
      Response.json({ errorMessages: [], errors: { summary: "is required" } }, { status: 400 }),
    );
    await expect(run(jira, ctx, "list_projects", {})).rejects.toThrow(
      "Atlassian error 400: summary: is required",
    );
    expect(calls[0]!.url).toBe(
      "https://team.atlassian.net/rest/api/3/project/search?maxResults=50",
    );
    expect(calls[0]!.init).toMatchObject({
      redirect: "error",
      headers: {
        authorization: `Basic ${Buffer.from("me@example.com:token").toString("base64")}`,
      },
    });
  });
});

describe("Jira", () => {
  it("converts plain text to and from Atlassian documents", () => {
    const document = textToAdf("one\ntwo\n\nthree");
    expect(document.content).toHaveLength(2);
    expect(adfToText(document).trim()).toBe("one\ntwo\nthree");
  });

  it("searches and links the issues", async () => {
    const { ctx } = context(atlassianSite, () =>
      Response.json({
        issues: [{ key: "AB-1", fields: { summary: "Bug", status: { name: "To Do" } } }],
        nextPageToken: "next",
      }),
    );
    expect(await run(jira, ctx, "search_issues", { jql: "project = AB" })).toMatchObject({
      issues: [{ key: "AB-1", status: "To Do", url: "https://team.atlassian.net/browse/AB-1" }],
      nextPageToken: "next",
    });
  });

  it("only changes the fields given", async () => {
    const { ctx, calls } = context(atlassianSite, () => new Response(null, { status: 204 }));
    await run(jira, ctx, "update_issue", { issueKey: "AB-1", assigneeId: null });
    expect(sent(calls[0]!)).toEqual({ fields: { assignee: null } });
    expect(() => run(jira, ctx, "update_issue", { issueKey: "../x" })).toThrow("Not an issue key");
  });
});

describe("Confluence", () => {
  it("escapes text for pages and searches", () => {
    expect(textToStorage("<script>\n&\n\nb")).toBe("<p>&lt;script&gt;<br />&amp;</p><p>b</p>");
    expect(cqlText('a" OR type = "b\\')).toBe('"a\\" OR type = \\"b\\\\"');
  });

  it("updates on top of the version that was read", async () => {
    const { ctx, calls } = context(atlassianSite, () =>
      Response.json({ id: "7", version: { number: 4 } }),
    );
    await run(confluence, ctx, "update_page", {
      pageId: "7",
      version: 3,
      title: "T",
      body: "a < b",
    });
    expect(calls[0]!.url).toBe("https://team.atlassian.net/wiki/api/v2/pages/7");
    expect(sent(calls[0]!)).toMatchObject({
      version: { number: 4 },
      body: { representation: "storage", value: "<p>a &lt; b</p>" },
    });
  });
});

describe("Seerr", () => {
  const config = { server_url: "http://seerr.internal:5055/" };

  it("encodes searches as Seerr expects and leaves people out", async () => {
    const { ctx, calls } = context(config, () =>
      Response.json({
        page: 1,
        totalPages: 1,
        results: [
          { id: 1, mediaType: "movie", title: "Up", mediaInfo: { status: 5 } },
          { id: 2, mediaType: "person", name: "Someone" },
        ],
      }),
    );
    const result = await run(seerr, ctx, "search", { query: "it's up" });
    expect(calls[0]!.url).toBe("http://seerr.internal:5055/api/v1/search?query=it%27s%20up");
    expect(calls[0]!.init).toMatchObject({
      redirect: "error",
      headers: { "x-api-key": "token" },
    });
    expect(result).toMatchObject({ results: [{ mediaId: 1, status: "available" }] });
  });

  it("requests all seasons unless told otherwise", async () => {
    const { ctx, calls } = context(config, () =>
      Response.json({ id: 9, status: 2 }, { status: 201 }),
    );
    await run(seerr, ctx, "create_request", { mediaType: "tv", mediaId: 5 });
    await run(seerr, ctx, "create_request", { mediaType: "movie", mediaId: 6 });
    expect(sent(calls[0]!)).toEqual({ mediaType: "tv", mediaId: 5, seasons: "all" });
    expect(sent(calls[1]!)).toEqual({ mediaType: "movie", mediaId: 6 });
  });

  it("says when there was nothing to request", async () => {
    const { ctx } = context(config, () => Response.json({}, { status: 202 }));
    await expect(
      run(seerr, ctx, "create_request", { mediaType: "tv", mediaId: 5 }),
    ).rejects.toThrow("already requested");
  });
});
