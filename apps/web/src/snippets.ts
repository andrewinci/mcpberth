export interface SnippetOptions {
  baseUrl: string;
  token: string;
  /** Set when mcpberth sits behind Cloudflare Access with a service token. */
  access?: { clientId: string; clientSecret: string };
}

export const clients = [
  "OpenCode",
  "Gemini app",
  "Claude Desktop",
  "Cursor",
  "Generic JSON",
] as const;
export type ClientName = (typeof clients)[number];

export interface Snippet {
  label: string;
  text: string;
}

const json = (value: unknown) => JSON.stringify(value, null, 2);
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

export function snippets({
  baseUrl,
  token,
  access,
}: SnippetOptions): Record<ClientName, Snippet[]> {
  const url = `${baseUrl}/mcp`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(access && {
      "CF-Access-Client-Id": access.clientId,
      "CF-Access-Client-Secret": access.clientSecret,
    }),
  };

  const command = [
    `opencode mcp add mcpberth --global --url ${quote(url)}`,
    ...Object.entries(headers).map(([name, value]) => `--header ${quote(`${name}=${value}`)}`),
  ].join(" \\\n  ");

  // mcp-remote mangles spaces in arguments on some platforms, so values go through env vars.
  const env = Object.fromEntries(
    Object.values(headers).map((value, i) => [`MCPBERTH_HEADER_${i + 1}`, value]),
  );
  const insecure = url.startsWith("http:") && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url);
  const remoteArgs = Object.keys(headers).flatMap((name, i) => [
    "--header",
    `${name}:\${MCPBERTH_HEADER_${i + 1}}`,
  ]);

  return {
    OpenCode: [
      { label: "Run this command", text: command },
      { label: "Then check the connection", text: "opencode mcp list" },
      {
        label: "Or add it to opencode.json yourself",
        text: json({
          $schema: "https://opencode.ai/config.json",
          mcp: { servers: { mcpberth: { type: "remote", url, oauth: false, headers } } },
        }),
      },
    ],
    // Signs in over OAuth, so neither a token nor extra headers apply.
    "Gemini app": [
      {
        label:
          "On gemini.google.com, open Settings, then Connected Apps, add a custom app with this URL, then sign in and click Allow",
        text: url,
      },
    ],
    "Claude Desktop": [
      {
        label: "Add to claude_desktop_config.json",
        text: json({
          mcpServers: {
            mcpberth: {
              command: "npx",
              args: ["-y", "mcp-remote", url, ...(insecure ? ["--allow-http"] : []), ...remoteArgs],
              env,
            },
          },
        }),
      },
    ],
    Cursor: [
      { label: "Add to mcp.json", text: json({ mcpServers: { mcpberth: { url, headers } } }) },
    ],
    "Generic JSON": [
      {
        label: "For other Streamable HTTP clients",
        text: json({ mcpServers: { mcpberth: { type: "streamable-http", url, headers } } }),
      },
    ],
  };
}
