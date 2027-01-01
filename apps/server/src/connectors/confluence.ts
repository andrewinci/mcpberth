import { z } from "zod";
import { atlassian, ATLASSIAN_HIGHLIGHT, atlassianConfig, site } from "./atlassian.js";
import { type Connector, ConnectorError, defineTool } from "./types.js";

const MAX_BODY = 50_000;
const API = "/wiki/api/v2";

interface Page {
  id: string;
  title: string;
  spaceId: string;
  parentId?: string | null;
  version?: { number: number; createdAt?: string };
  body?: { storage?: { value: string } };
  _links?: { webui?: string };
}

const escapeXml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Plain text as storage format, with blank lines separating paragraphs. */
export function textToStorage(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .filter((paragraph) => paragraph.trim())
    .map((paragraph) => `<p>${escapeXml(paragraph).replace(/\n/g, "<br />")}</p>`)
    .join("");
}

/** A quoted CQL string. */
export const cqlText = (text: string) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

const id = z.string().regex(/^\d+$/, "Not a Confluence ID");
const limit = z.number().int().min(1).max(100).optional();
const format = z
  .enum(["text", "storage"])
  .optional()
  .describe("text (default), or storage for Confluence's XHTML storage format");
const body = z.string().max(MAX_BODY);

const representation = (value: string, kind: "text" | "storage" | undefined) => ({
  representation: "storage",
  value: kind === "storage" ? value : textToStorage(value),
});

export const confluence: Connector = {
  id: "confluence",
  category: "developer",
  name: "Confluence",
  description: "Search and read Confluence pages, write them and comment on them.",
  icon: "📘",
  highlights: [ATLASSIAN_HIGHLIGHT],
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/atlassian.md",
  configSchema: atlassianConfig,
  async healthcheck(ctx) {
    await atlassian(ctx, `${API}/spaces`, { query: { limit: "1" } });
  },
  tools: (ctx) => {
    const link = (path: string | undefined) => path && `${site(ctx)}/wiki${path}`;
    return [
      defineTool({
        name: "list_spaces",
        description: "List spaces",
        input: z.object({ key: z.string().optional(), limit }),
        handler: async (input) => {
          const result = await atlassian<{
            results: { id: string; key: string; name: string }[];
          }>(ctx, `${API}/spaces`, {
            query: { keys: input.key, limit: String(input.limit ?? 50) },
          });
          return result.results.map((space) => ({
            id: space.id,
            key: space.key,
            name: space.name,
          }));
        },
      }),
      defineTool({
        name: "search",
        description: "Search for content by text, or with CQL",
        input: z.object({
          text: z.string().min(1).optional(),
          cql: z
            .string()
            .min(1)
            .optional()
            .describe("Used instead of text, e.g. type = page AND space = DOCS"),
          limit,
        }),
        handler: async (input) => {
          const cql = input.cql ?? (input.text && `type = page AND text ~ ${cqlText(input.text)}`);
          if (!cql) throw new ConnectorError("Give text or cql to search for.");
          const result = await atlassian<{
            results: {
              content?: { id: string; type: string };
              title: string;
              excerpt?: string;
              url?: string;
              lastModified?: string;
            }[];
          }>(ctx, "/wiki/rest/api/search", {
            query: { cql, limit: String(input.limit ?? 20) },
          });
          return result.results.map((hit) => ({
            id: hit.content?.id,
            type: hit.content?.type,
            title: hit.title,
            excerpt: hit.excerpt,
            lastModified: hit.lastModified,
            url: link(hit.url),
          }));
        },
      }),
      defineTool({
        name: "get_page",
        description: "Read a page in storage format, with the version needed to update it",
        input: z.object({ pageId: id }),
        handler: async (input) => {
          const page = await atlassian<Page>(ctx, `${API}/pages/${input.pageId}`, {
            query: { "body-format": "storage" },
          });
          const value = page.body?.storage?.value ?? "";
          return {
            id: page.id,
            title: page.title,
            spaceId: page.spaceId,
            parentId: page.parentId,
            version: page.version?.number,
            updated: page.version?.createdAt,
            url: link(page._links?.webui),
            body: value.slice(0, MAX_BODY),
            truncated: value.length > MAX_BODY,
          };
        },
      }),
      defineTool({
        name: "create_page",
        description: "Create and publish a page",
        input: z.object({
          spaceId: id.describe("From list_spaces"),
          title: z.string().min(1).max(255),
          body,
          format,
          parentId: id.optional(),
        }),
        handler: async (input) => {
          const page = await atlassian<Page>(ctx, `${API}/pages`, {
            method: "POST",
            body: {
              spaceId: input.spaceId,
              status: "current",
              title: input.title,
              parentId: input.parentId,
              body: representation(input.body, input.format),
            },
          });
          return { id: page.id, url: link(page._links?.webui) };
        },
      }),
      defineTool({
        name: "update_page",
        description:
          "Replace a page's title and whole body. Read it first; do not use on a truncated page",
        input: z.object({
          pageId: id,
          version: z.number().int().min(1).describe("The version returned by get_page"),
          title: z.string().min(1).max(255),
          body,
          format,
        }),
        handler: async (input) => {
          const page = await atlassian<Page>(ctx, `${API}/pages/${input.pageId}`, {
            method: "PUT",
            body: {
              id: input.pageId,
              status: "current",
              title: input.title,
              body: representation(input.body, input.format),
              version: { number: input.version + 1 },
            },
          });
          return { id: page.id, version: page.version?.number, url: link(page._links?.webui) };
        },
      }),
      defineTool({
        name: "list_comments",
        description: "List the footer comments of a page",
        input: z.object({ pageId: id, limit }),
        handler: async (input) => {
          const result = await atlassian<{ results: Page[] }>(
            ctx,
            `${API}/pages/${input.pageId}/footer-comments`,
            { query: { "body-format": "storage", limit: String(input.limit ?? 25) } },
          );
          return result.results.map((comment) => ({
            id: comment.id,
            created: comment.version?.createdAt,
            body: comment.body?.storage?.value.slice(0, MAX_BODY),
          }));
        },
      }),
      defineTool({
        name: "add_comment",
        description: "Comment at the foot of a page",
        input: z.object({ pageId: id, text: z.string().trim().min(1).max(MAX_BODY) }),
        handler: async (input) => {
          const comment = await atlassian<{ id: string }>(ctx, `${API}/footer-comments`, {
            method: "POST",
            body: { pageId: input.pageId, body: representation(input.text, "text") },
          });
          return { id: comment.id };
        },
      }),
    ];
  },
};
