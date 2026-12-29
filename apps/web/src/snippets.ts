export function snippets(baseUrl: string, token = "YOUR_TOKEN") {
  const url = `${baseUrl}/mcp`;
  const authorization = `Bearer ${token}`;
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  return {
    "Claude Desktop": json({
      mcpServers: {
        mcpberth: {
          command: "npx",
          args: ["-y", "mcp-remote", url, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: authorization },
        },
      },
    }),
    Cursor: json({ mcpServers: { mcpberth: { url, headers: { Authorization: authorization } } } }),
    "Generic JSON": json({
      mcpServers: {
        mcpberth: { type: "streamable-http", url, headers: { Authorization: authorization } },
      },
    }),
  };
}
