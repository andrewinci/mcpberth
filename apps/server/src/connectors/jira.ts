import { z } from "zod";
import { atlassian, ATLASSIAN_HIGHLIGHT, atlassianConfig, site } from "./atlassian.js";
import { type Connector, defineTool, type InstallContext } from "./types.js";

const MAX_TEXT = 20_000;
const API = "/rest/api/3";

/** Atlassian Document Format, which Jira uses for all long text. */
interface Node {
  type: string;
  text?: string;
  attrs?: { text?: string; url?: string; shortName?: string };
  content?: Node[];
}

const BLOCKS = new Set(["paragraph", "heading", "codeBlock", "tableRow", "rule"]);

export function adfToText(node: Node | null | undefined): string {
  if (!node) return "";
  if (node.type === "hardBreak") return "\n";
  const own = node.text ?? node.attrs?.text ?? node.attrs?.url ?? node.attrs?.shortName ?? "";
  const inner = (node.content ?? []).map(adfToText).join("");
  const prefix = node.type === "listItem" ? "- " : "";
  return prefix + own + inner + (BLOCKS.has(node.type) ? "\n" : "");
}

/** Plain text, with blank lines separating paragraphs. */
export function textToAdf(text: string) {
  return {
    type: "doc",
    version: 1,
    content: text
      .replace(/\r\n?/g, "\n")
      .split(/\n{2,}/)
      .filter((paragraph) => paragraph.trim())
      .map((paragraph) => ({
        type: "paragraph",
        content: paragraph
          .split("\n")
          .flatMap((line, i) => [
            ...(i ? [{ type: "hardBreak" }] : []),
            ...(line ? [{ type: "text", text: line }] : []),
          ]),
      })),
  };
}

const readable = (node: Node | null | undefined) => adfToText(node).trim().slice(0, MAX_TEXT);

interface Person {
  accountId: string;
  displayName: string;
}

interface Issue {
  key: string;
  fields: {
    summary?: string;
    status?: { name: string };
    issuetype?: { name: string };
    priority?: { name: string } | null;
    assignee?: Person | null;
    reporter?: Person | null;
    labels?: string[];
    parent?: { key: string };
    updated?: string;
    description?: Node | null;
    comment?: {
      total?: number;
      comments: { id: string; author?: Person; created: string; body?: Node }[];
    };
  };
}

const SUMMARY_FIELDS = "summary,status,issuetype,priority,assignee,updated";

function summary(ctx: InstallContext, { key, fields }: Issue) {
  return {
    key,
    summary: fields.summary,
    status: fields.status?.name,
    type: fields.issuetype?.name,
    priority: fields.priority?.name,
    assignee: fields.assignee?.displayName,
    updated: fields.updated,
    url: `${site(ctx)}/browse/${key}`,
  };
}

const issueKey = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*-\d+$/, "Not an issue key, like ABC-123");
const projectKey = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/, "Not a project key");
const issuePath = (key: string) => `${API}/issue/${encodeURIComponent(key)}`;
const limit = z.number().int().min(1).max(100).optional();
const labels = z.array(z.string().regex(/^\S+$/, "Labels cannot contain spaces")).max(50);

export const jira: Connector = {
  id: "jira",
  category: "developer",
  name: "Jira",
  description: "Search Jira issues, read and write them, comment and move them along.",
  icon: "🎫",
  highlights: [ATLASSIAN_HIGHLIGHT],
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/atlassian.md",
  configSchema: atlassianConfig,
  async healthcheck(ctx) {
    await atlassian(ctx, `${API}/myself`);
  },
  tools: (ctx) => [
    defineTool({
      name: "list_projects",
      description: "List projects",
      input: z.object({ search: z.string().optional(), limit }),
      handler: async (input) => {
        const result = await atlassian<{ values: { key: string; name: string }[] }>(
          ctx,
          `${API}/project/search`,
          { query: { query: input.search, maxResults: String(input.limit ?? 50) } },
        );
        return result.values.map(({ key, name }) => ({ key, name }));
      },
    }),
    defineTool({
      name: "search_issues",
      description: "Search issues with JQL",
      input: z.object({
        jql: z
          .string()
          .min(1)
          .describe(
            "Needs a restriction, e.g. assignee = currentUser() AND statusCategory != Done " +
              "ORDER BY updated DESC",
          ),
        limit,
        pageToken: z.string().optional().describe("From a previous search, for more results"),
      }),
      handler: async (input) => {
        const result = await atlassian<{ issues: Issue[]; nextPageToken?: string }>(
          ctx,
          `${API}/search/jql`,
          {
            query: {
              jql: input.jql,
              fields: SUMMARY_FIELDS,
              maxResults: String(input.limit ?? 20),
              nextPageToken: input.pageToken,
            },
          },
        );
        return {
          issues: result.issues.map((issue) => summary(ctx, issue)),
          nextPageToken: result.nextPageToken,
        };
      },
    }),
    defineTool({
      name: "get_issue",
      description: "Read an issue with its description and latest comments",
      input: z.object({ issueKey }),
      handler: async (input) => {
        const [issue, comments] = await Promise.all([
          atlassian<Issue>(ctx, issuePath(input.issueKey), {
            query: { fields: `${SUMMARY_FIELDS},reporter,labels,parent,description` },
          }),
          atlassian<NonNullable<Issue["fields"]["comment"]>>(
            ctx,
            `${issuePath(input.issueKey)}/comment`,
            { query: { orderBy: "-created", maxResults: "20" } },
          ),
        ]);
        return {
          ...summary(ctx, issue),
          reporter: issue.fields.reporter?.displayName,
          labels: issue.fields.labels,
          parent: issue.fields.parent?.key,
          description: readable(issue.fields.description),
          commentCount: comments.total,
          comments: [...comments.comments].reverse().map((comment) => ({
            id: comment.id,
            author: comment.author?.displayName,
            created: comment.created,
            text: readable(comment.body),
          })),
        };
      },
    }),
    defineTool({
      name: "list_issue_types",
      description: "List the kinds of issue a project accepts",
      input: z.object({ projectKey }),
      handler: async (input) => {
        const result = await atlassian<{ issueTypes: { name: string; subtask: boolean }[] }>(
          ctx,
          `${API}/issue/createmeta/${encodeURIComponent(input.projectKey)}/issuetypes`,
        );
        return result.issueTypes.map(({ name, subtask }) => ({ name, subtask }));
      },
    }),
    defineTool({
      name: "create_issue",
      description: "Create an issue",
      input: z.object({
        projectKey,
        issueType: z.string().min(1).describe("A name from list_issue_types, e.g. Task"),
        summary: z.string().min(1).max(255),
        description: z.string().max(MAX_TEXT).optional().describe("Plain text"),
        parentKey: issueKey.optional(),
        labels: labels.optional(),
      }),
      handler: async (input) => {
        const created = await atlassian<{ key: string }>(ctx, `${API}/issue`, {
          method: "POST",
          body: {
            fields: {
              project: { key: input.projectKey },
              issuetype: { name: input.issueType },
              summary: input.summary,
              description: input.description ? textToAdf(input.description) : undefined,
              parent: input.parentKey ? { key: input.parentKey } : undefined,
              labels: input.labels,
            },
          },
        });
        return { key: created.key, url: `${site(ctx)}/browse/${created.key}` };
      },
    }),
    defineTool({
      name: "update_issue",
      description: "Change fields of an issue. Fields that are left out stay as they are",
      input: z.object({
        issueKey,
        summary: z.string().min(1).max(255).optional(),
        description: z
          .string()
          .max(MAX_TEXT)
          .optional()
          .describe("Plain text; replaces the whole description, including its formatting"),
        labels: labels.optional().describe("Replaces all labels"),
        assigneeId: z
          .string()
          .nullable()
          .optional()
          .describe("An accountId from search_users, or null to unassign"),
      }),
      handler: async (input) => {
        const { description, assigneeId } = input;
        await atlassian(ctx, issuePath(input.issueKey), {
          method: "PUT",
          body: {
            fields: {
              summary: input.summary,
              description: description === undefined ? undefined : textToAdf(description),
              labels: input.labels,
              assignee: assigneeId === undefined ? undefined : assigneeId && { id: assigneeId },
            },
          },
        });
        return { updated: input.issueKey };
      },
    }),
    defineTool({
      name: "search_users",
      description: "Find people by name or email, to assign issues to",
      input: z.object({ query: z.string().min(1) }),
      handler: async (input) => {
        const people = await atlassian<Person[]>(ctx, `${API}/user/search`, {
          query: { query: input.query, maxResults: "20" },
        });
        return people.map(({ accountId, displayName }) => ({ accountId, displayName }));
      },
    }),
    defineTool({
      name: "add_comment",
      description: "Comment on an issue",
      input: z.object({ issueKey, text: z.string().trim().min(1).max(MAX_TEXT) }),
      handler: async (input) => {
        const comment = await atlassian<{ id: string }>(
          ctx,
          `${issuePath(input.issueKey)}/comment`,
          { method: "POST", body: { body: textToAdf(input.text) } },
        );
        return { id: comment.id };
      },
    }),
    defineTool({
      name: "list_transitions",
      description: "List the moves to another status that an issue allows",
      input: z.object({ issueKey }),
      handler: async (input) => {
        const result = await atlassian<{
          transitions: { id: string; name: string; to?: { name: string } }[];
        }>(ctx, `${issuePath(input.issueKey)}/transitions`);
        return result.transitions.map(({ id, name, to }) => ({ id, name, status: to?.name }));
      },
    }),
    defineTool({
      name: "transition_issue",
      description: "Move an issue to another status",
      input: z.object({
        issueKey,
        transitionId: z.string().regex(/^\d+$/).describe("From list_transitions"),
      }),
      handler: async (input) => {
        await atlassian(ctx, `${issuePath(input.issueKey)}/transitions`, {
          method: "POST",
          body: { transition: { id: input.transitionId } },
        });
        return { moved: input.issueKey };
      },
    }),
  ],
};
