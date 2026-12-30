import { randomUUID } from "node:crypto";
import { z } from "zod";
import { googleFetch, googleOAuth, type GoogleRequest } from "./google.js";
import { type Connector, ConnectorError, defineTool, type InstallContext } from "./types.js";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FIELDS = "id,name,mimeType,size,modifiedTime,webViewLink,parents";
const MAX_DOWNLOAD = 2_000_000;
const MAX_TEXT = 100_000;

const api = <T>(ctx: InstallContext, path: string, options?: GoogleRequest) =>
  googleFetch<T>(ctx, API + path, options);

const exports: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};

const quote = (value: string) => `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

export function searchQuery(text?: string, folderId?: string): string {
  return [
    "trashed = false",
    text && `fullText contains ${quote(text)}`,
    folderId && `${quote(folderId)} in parents`,
  ]
    .filter(Boolean)
    .join(" and ");
}

const fileId = z.object({ fileId: z.string().min(1) });
const filePath = (id: string) => `/files/${encodeURIComponent(id)}`;

export const googleDrive: Connector = {
  id: "google-drive",
  category: "files",
  name: "Google Drive",
  description: "Search and read files, and create new ones.",
  icon: "📁",
  docsUrl: "https://github.com/andrewinci/mcpberth/blob/main/docs/google.md",
  configSchema: z.object({}),
  // Reading everything, but writing only to files this app created.
  oauth: googleOAuth(["drive.readonly", "drive.file"]),
  async healthcheck(ctx) {
    await api(ctx, "/about", { query: { fields: "user" } });
  },
  tools: (ctx) => [
    defineTool({
      name: "search_files",
      description: "Find files by their content or name",
      input: z.object({
        text: z.string().optional(),
        folderId: z.string().optional().describe("Only files directly in this folder"),
        maxResults: z.number().int().min(1).max(100).optional(),
      }),
      handler: async (input) =>
        api(ctx, "/files", {
          query: {
            q: searchQuery(input.text, input.folderId),
            pageSize: String(input.maxResults ?? 20),
            fields: `files(${FIELDS})`,
            supportsAllDrives: "true",
            includeItemsFromAllDrives: "true",
          },
        }),
    }),
    defineTool({
      name: "get_file",
      description: "Get a file's details",
      input: fileId,
      handler: async (input) =>
        api(ctx, filePath(input.fileId), {
          query: { fields: FIELDS, supportsAllDrives: "true" },
        }),
    }),
    defineTool({
      name: "read_file",
      description: "Read the text of a document, spreadsheet (CSV), presentation or text file",
      input: fileId,
      handler: async (input) => {
        const file = await api<{ mimeType: string; size?: string }>(ctx, filePath(input.fileId), {
          query: { fields: "mimeType,size", supportsAllDrives: "true" },
        });
        const exportType = exports[file.mimeType];
        if (!exportType) {
          if (!/^text\/|^application\/(json|xml|x-yaml)/.test(file.mimeType)) {
            throw new ConnectorError(`Cannot read ${file.mimeType} files as text`);
          }
          if (Number(file.size) > MAX_DOWNLOAD) throw new ConnectorError("The file is too large");
        }
        const text = await api<string>(
          ctx,
          filePath(input.fileId) + (exportType ? "/export" : ""),
          {
            query: exportType
              ? { mimeType: exportType }
              : { alt: "media", supportsAllDrives: "true" },
            text: true,
          },
        );
        return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n[truncated]` : text;
      },
    }),
    defineTool({
      name: "create_file",
      description: "Create a text file",
      input: z.object({
        name: z.string().min(1),
        content: z.string(),
        folderId: z.string().optional(),
        mimeType: z.enum(["text/plain", "text/markdown", "text/csv"]).optional(),
      }),
      handler: async (input) => {
        const boundary = randomUUID();
        const metadata = JSON.stringify({
          name: input.name,
          ...(input.folderId && { parents: [input.folderId] }),
        });
        const part = (type: string, content: string) =>
          `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\n\r\n${content}\r\n`;
        return googleFetch(ctx, UPLOAD, {
          method: "POST",
          query: { uploadType: "multipart", fields: FIELDS, supportsAllDrives: "true" },
          raw: {
            contentType: `multipart/related; boundary=${boundary}`,
            body:
              part("application/json", metadata) +
              part(input.mimeType ?? "text/plain", input.content) +
              `--${boundary}--`,
          },
        });
      },
    }),
  ],
};
