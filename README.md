# mcpberth

Self-hosted multi-user MCP proxy: one URL + token per user, many connectors.

Sign in with a password or your OIDC provider, install connectors from the catalog ([Google Calendar, Gmail,
Drive and Tasks](docs/google.md), [OpenCode](docs/opencode.md), [Jira and Confluence](docs/atlassian.md), [Seerr](docs/seerr.md), [Telegram](docs/telegram.md), [WhatsApp](docs/whatsapp.md), and [Apple iCloud Mail, Calendar and Contacts](docs/apple.md)),
create a token, and paste the endpoint into your LLM
client. See [docs/SPEC.md](docs/SPEC.md) for the design.

## Try it

```sh
docker run --rm -p 8080:8080 -v mcpberth-data:/data \
  -e BASE_URL=http://localhost:8080 \
  -e ADMIN_USERNAME=admin -e ADMIN_PASSWORD=change-me-please \
  -e OUTBOUND_ALLOWED_HOSTS=api.telegram.org:443 \
  -e MCPBERTH_ENCRYPTION_KEY="$(openssl rand -base64 32)" \
  -e SESSION_SECRET="$(openssl rand -hex 32)" \
  ghcr.io/andrewinci/mcpberth:latest
```

Then open <http://localhost:8080> and sign in. The keys above are new on every run, so keep them
fixed if you want stored connector secrets to survive a restart.

## Deploy

```sh
cp .env.example .env   # fill it in, and remove DATA_DIR
docker run -d --env-file .env -p 8080:8080 -v mcpberth-data:/data \
  --read-only --tmpfs /tmp ghcr.io/andrewinci/mcpberth:latest
```

- Configure at least one login method: OIDC, `ADMIN_USERNAME` with `ADMIN_PASSWORD`, or both.
- For OIDC, register `${BASE_URL}/auth/callback` as the redirect URI in your provider.
- Keep `MCPBERTH_ENCRYPTION_KEY` safe: stored connector secrets cannot be read without it.
- Run a single instance. Terminate TLS in a reverse proxy, with response buffering off for `/mcp`
  and `/sse`, and set `TRUST_PROXY` so that login rate limits and logs see real client addresses.
- Behind an identity-aware proxy, exempt `/mcp`, `/sse` and `/messages`; the token is the auth there.
- With no `ALLOWED_EMAILS` or `ALLOWED_EMAIL_DOMAINS`, anyone your provider accepts can sign in.

| Variable                                              | Default | Notes                          |
| ----------------------------------------------------- | ------- | ------------------------------ |
| `BASE_URL`                                            |         | Required. Public URL           |
| `MCPBERTH_ENCRYPTION_KEY`                             |         | Required. 32 bytes, base64     |
| `SESSION_SECRET`                                      |         | Required. At least 32 chars    |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` |         | OIDC login, set all or none    |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD`                    |         | Password login for one admin   |
| `ADMIN_EMAILS`, `ALLOWED_EMAILS`                      |         | Comma-separated                |
| `ALLOWED_EMAIL_DOMAINS`                               |         | Comma-separated                |
| `DATA_DIR`                                            | `/data` | SQLite database location       |
| `PORT`                                                | `8080`  |                                |
| `TRUST_PROXY`                                         | `false` | `true`, or proxy IPs/CIDRs     |
| `LOG_LEVEL`                                           | `info`  |                                |
| `RATE_LIMIT_PER_MINUTE`                               | `120`   | MCP requests per token         |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`            |         | Required for Google connectors |
| `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`                |         | For Telegram (your account)    |
| `OUTBOUND_ALLOWED_HOSTS`                              |         | Allowed outbound connections   |
| `METRICS_TOKEN`                                       |         | Enables `/metrics`             |
| `TOOL_TIMEOUT_MS`                                     | `30000` | Per tool call                  |

Releases: push a `vX.Y.Z` tag to publish a versioned image.

## Monitoring

The **Dashboard** charts each user's calls over time, by connector, client and tool, and shows where
calls come from. The **Activity** page is the audit log: who called what, when, with which token, from
which client, device and address, along with sign-ins, rejected requests and changes. Admins can see
all users. History is kept for 90 days; arguments and results are never stored.

The client name and version are what each client says about itself, and MCP does not reveal the model.
To tell devices apart, give each one its own token. Behind a reverse proxy, set `TRUST_PROXY`, or
every call appears to come from the proxy.

For Prometheus, set `METRICS_TOKEN` (at least 16 characters) to enable `/metrics`:

```yaml
scrape_configs:
  - job_name: mcpberth
    authorization:
      credentials: <METRICS_TOKEN>
    static_configs:
      - targets: ["mcpberth:8080"]
```

It exports `mcpberth_tool_calls_total{connector,tool,outcome}`,
`mcpberth_tool_call_duration_seconds`, `mcpberth_mcp_sessions` and Node process metrics. If you
expose mcpberth publicly, keep `/metrics` behind your access proxy.

## Outbound connections

mcpberth connects to nothing unless it is listed in `OUTBOUND_ALLOWED_HOSTS`, including your sign-on
provider. See [outbound connections](docs/outbound.md) for what each connector needs.

## Kubernetes

Use the [Helm chart](charts/mcpberth/README.md), which also applies a network policy from the same
list.

## Skills and custom MCP servers

Add reusable instructions for your assistant ([skills](docs/skills.md)), and expose other MCP servers
through the same endpoint ([custom MCP servers](docs/custom-mcp.md)).

## Expose it with Cloudflare Tunnel

This publishes mcpberth without opening inbound ports: people sign in through Cloudflare Access, and
LLM clients authenticate with an Access service token. Create the Access rules before the tunnel
hostname, so that mcpberth is never open to everyone.

1. In Cloudflare Zero Trust, create a **service token** (Access → Service Auth) and save its client
   ID and secret.
2. Create a self-hosted Access application for `mcp.example.com` with an **Allow** policy listing your
   emails or identity provider group. This covers the web UI.
3. Create a second self-hosted Access application for the paths `mcp.example.com/mcp`,
   `mcp.example.com/sse` and `mcp.example.com/messages`, with a policy whose action is
   **Service Auth** and which includes the service token.
4. Create a tunnel, run `cloudflared` next to mcpberth with the tunnel token, and route
   `mcp.example.com` to mcpberth, for example `http://mcpberth.<namespace>.svc:8080` in Kubernetes.
   mcpberth needs no other public exposure.
5. Set `BASE_URL=https://mcp.example.com`.

Clients then send the service token along with their mcpberth token. The **Tokens** page generates
these configs, including for OpenCode. In Cursor:

```json
{
  "mcpServers": {
    "mcpberth": {
      "url": "https://mcp.example.com/mcp",
      "headers": {
        "Authorization": "Bearer mb_...",
        "CF-Access-Client-Id": "<client id>",
        "CF-Access-Client-Secret": "<client secret>"
      }
    }
  }
}
```

In Claude Desktop, through `mcp-remote`:

```json
{
  "mcpServers": {
    "mcpberth": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://mcp.example.com/mcp",
        "--header",
        "Authorization:${AUTH_HEADER}",
        "--header",
        "CF-Access-Client-Id:${CF_ID}",
        "--header",
        "CF-Access-Client-Secret:${CF_SECRET}"
      ],
      "env": {
        "AUTH_HEADER": "Bearer mb_...",
        "CF_ID": "<client id>",
        "CF_SECRET": "<client secret>"
      }
    }
  }
}
```

Web-based clients that cannot send custom headers, such as the claude.ai and ChatGPT connectors, do
not work with this setup.

## Develop

`pnpm dev` runs the API (reading `.env`, which needs the variables above; a password login is enough) and the Vite dev
server. For login through Vite, set `BASE_URL=http://localhost:5173`.

`pnpm lint`, `pnpm typecheck`, `pnpm test`. After changing the schema, run
`pnpm --filter @mcpberth/server db:generate` and commit the migration.
