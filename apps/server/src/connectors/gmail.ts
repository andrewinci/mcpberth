import { z } from "zod";
import { googleFetch, googleOAuth, type GoogleRequest } from "./google.js";
import { type Connector, defineTool, type InstallContext } from "./types.js";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const MAX_BODY = 50_000;

const api = <T>(ctx: InstallContext, path: string, options?: GoogleRequest) =>
  googleFetch<T>(ctx, API + path, options);

interface Part {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: Part[];
  filename?: string;
}

interface Message {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  payload?: Part;
}

function header(message: Message, name: string): string | undefined {
  return message.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;
}

function findBody(part: Part | undefined, mimeType: string): string | undefined {
  if (!part) return undefined;
  if (part.mimeType === mimeType && part.body?.data && !part.filename) {
    return Buffer.from(part.body.data, "base64url").toString("utf8");
  }
  for (const child of part.parts ?? []) {
    const found = findBody(child, mimeType);
    if (found !== undefined) return found;
  }
  return undefined;
}

function summary(message: Message) {
  return {
    id: message.id,
    threadId: message.threadId,
    from: header(message, "From"),
    to: header(message, "To"),
    cc: header(message, "Cc"),
    subject: header(message, "Subject"),
    date: header(message, "Date"),
    labels: message.labelIds,
    snippet: message.snippet,
  };
}

export function readMessage(message: Message) {
  const text =
    findBody(message.payload, "text/plain") ??
    findBody(message.payload, "text/html")
      ?.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/[ \t]+/g, " ");
  return { ...summary(message), body: text?.slice(0, MAX_BODY) };
}

// Line breaks would let a value add headers of its own.
const oneLine = z.string().regex(/^[^\r\n]*$/, "Must be a single line");
const addresses = z.array(z.email()).min(1);

const emailFields = {
  to: addresses,
  cc: addresses.optional(),
  bcc: addresses.optional(),
  subject: oneLine,
  body: z.string().describe("Plain text"),
  replyToMessageId: z.string().optional().describe("Message to reply to, to stay in its thread"),
};

type Email = z.output<z.ZodObject<typeof emailFields>>;

const encodeWord = (value: string) =>
  /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`;

export function mimeMessage(email: Email, inReplyTo?: string): string {
  const headers = [
    `To: ${email.to.join(", ")}`,
    email.cc && `Cc: ${email.cc.join(", ")}`,
    email.bcc && `Bcc: ${email.bcc.join(", ")}`,
    `Subject: ${encodeWord(email.subject)}`,
    inReplyTo && `In-Reply-To: ${inReplyTo}`,
    inReplyTo && `References: ${inReplyTo}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ].filter(Boolean);
  const body = Buffer.from(email.body).toString("base64").replace(/.{76}/g, "$&\r\n");
  return `${headers.join("\r\n")}\r\n\r\n${body}`;
}

async function outgoing(ctx: InstallContext, email: Email) {
  let original: Message | undefined;
  if (email.replyToMessageId) {
    original = await api<Message>(ctx, `/messages/${encodeURIComponent(email.replyToMessageId)}`, {
      query: { format: "metadata", metadataHeaders: "Message-ID" },
    });
  }
  const mime = mimeMessage(email, original && header(original, "Message-ID"));
  return { raw: Buffer.from(mime).toString("base64url"), threadId: original?.threadId };
}

export const gmail: Connector = {
  id: "gmail",
  category: "email",
  name: "Gmail",
  description: "Search and read mail, write drafts, send and label messages.",
  icon: "✉️",
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/google.md",
  configSchema: z.object({}),
  oauth: googleOAuth(["gmail.modify"]),
  async healthcheck(ctx) {
    await api(ctx, "/profile");
  },
  tools: (ctx) => [
    defineTool({
      name: "search_messages",
      description: "Search mail, newest first",
      input: z.object({
        query: z.string().optional().describe("Gmail search syntax, e.g. from:ann is:unread"),
        maxResults: z.number().int().min(1).max(50).optional(),
      }),
      handler: async (input) => {
        const list = await api<{ messages?: { id: string }[] }>(ctx, "/messages", {
          query: { q: input.query, maxResults: String(input.maxResults ?? 10) },
        });
        return Promise.all(
          (list.messages ?? []).map(async ({ id }) =>
            summary(
              await api<Message>(ctx, `/messages/${id}`, {
                query: {
                  format: "metadata",
                  metadataHeaders: ["From", "To", "Cc", "Subject", "Date"],
                },
              }),
            ),
          ),
        );
      },
    }),
    defineTool({
      name: "get_message",
      description: "Read one message",
      input: z.object({ messageId: z.string().min(1) }),
      handler: async ({ messageId }) =>
        readMessage(await api<Message>(ctx, `/messages/${encodeURIComponent(messageId)}`)),
    }),
    defineTool({
      name: "get_thread",
      description: "Read every message of a conversation",
      input: z.object({ threadId: z.string().min(1) }),
      handler: async ({ threadId }) => {
        const thread = await api<{ messages?: Message[] }>(
          ctx,
          `/threads/${encodeURIComponent(threadId)}`,
        );
        return (thread.messages ?? []).map(readMessage);
      },
    }),
    defineTool({
      name: "list_labels",
      description: "List labels and their IDs",
      input: z.object({}),
      handler: async () => api(ctx, "/labels"),
    }),
    defineTool({
      name: "create_draft",
      description: "Save a draft without sending it",
      input: z.object(emailFields),
      handler: async (email) =>
        api(ctx, "/drafts", {
          method: "POST",
          body: { message: await outgoing(ctx, email) },
        }),
    }),
    defineTool({
      name: "send_message",
      description: "Send an email immediately",
      // A message read from the inbox could try to talk the model into sending one.
      defaultDisabled: true,
      input: z.object(emailFields),
      handler: async (email) =>
        api(ctx, "/messages/send", { method: "POST", body: await outgoing(ctx, email) }),
    }),
    defineTool({
      name: "modify_labels",
      description:
        "Add or remove labels. Remove UNREAD to mark as read, or INBOX to archive; add TRASH to bin.",
      input: z.object({
        messageId: z.string().min(1),
        add: z.array(z.string()).optional(),
        remove: z.array(z.string()).optional(),
      }),
      handler: async (input) =>
        api(ctx, `/messages/${encodeURIComponent(input.messageId)}/modify`, {
          method: "POST",
          body: { addLabelIds: input.add, removeLabelIds: input.remove },
        }),
    }),
  ],
};
