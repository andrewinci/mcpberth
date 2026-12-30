# Custom MCP servers

Expose the tools of another MCP server through your mcpberth endpoint.

1. Install **Custom MCP server** from the **Connectors** page. Install it once per server, and give
   each a name: it prefixes that server's tools.
2. Enter the server URL, for example `https://example.com/mcp`. A URL ending in `/sse` uses the
   legacy SSE transport.
3. If the server needs a key, enter it as the header value, for example `Bearer abc123`.
4. Save, then click **Test** to fetch its tools. Click **Test** again whenever the server changes.

Tools that a server adds after the first fetch start switched off.

## Limits

- Only tools are passed through, not resources or prompts.
- Servers that require an OAuth sign-in are not supported.
- Servers that run as a local command (stdio) are not supported.

## Trust

A server you add sees every argument your assistant passes to its tools, and its tool descriptions and
results reach your assistant, where they could try to make it act. Only add servers you trust.

## For operators

Any signed-in user can point this connector at any address mcpberth can reach, including hosts on your
private network. Set `CUSTOM_MCP_ALLOWED_HOSTS` to a comma-separated list of host names to limit it.
Cloud metadata addresses are always refused.
