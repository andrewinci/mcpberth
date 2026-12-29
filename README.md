# mcphub

Self-hosted multi-user MCP proxy: one URL + token per user, many connectors.

Sign in with your OIDC provider, install connectors from the catalog (currently
[Google Calendar](docs/google-calendar.md)), create a token, and paste the endpoint into your LLM
client. See [docs/SPEC.md](docs/SPEC.md) for the design.

## Try it

With Docker:

```sh
docker compose up --build
```

Or with Node 22+ and pnpm:

```sh
pnpm install
pnpm try
```

Then open <http://localhost:8080>. Both use a mock identity provider on port 8090 that signs you in
as an admin without a password, so use them only for local evaluation. On a remote machine, forward
ports 8080 and 8090 to your computer.

## Deploy

```sh
cp .env.example .env   # fill it in, and remove DATA_DIR
docker run -d --env-file .env -p 8080:8080 -v mcphub-data:/data \
  --read-only --tmpfs /tmp ghcr.io/andrewinci/mcphub:latest
```

- Register `${BASE_URL}/auth/callback` as the redirect URI in your OIDC provider.
- Keep `MCPHUB_ENCRYPTION_KEY` safe: stored connector secrets cannot be read without it.
- Run a single instance. Terminate TLS in a reverse proxy, with response buffering off for `/mcp`
  and `/sse`.
- Behind an identity-aware proxy, exempt `/mcp`, `/sse` and `/messages`; the token is the auth there.
- With no `ALLOWED_EMAILS` or `ALLOWED_EMAIL_DOMAINS`, anyone your provider accepts can sign in.

| Variable                                              | Default | Notes                       |
| ----------------------------------------------------- | ------- | --------------------------- |
| `BASE_URL`                                            |         | Required. Public URL        |
| `MCPHUB_ENCRYPTION_KEY`                               |         | Required. 32 bytes, base64  |
| `SESSION_SECRET`                                      |         | Required. At least 32 chars |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` |         | Required                    |
| `ADMIN_EMAILS`, `ALLOWED_EMAILS`                      |         | Comma-separated             |
| `ALLOWED_EMAIL_DOMAINS`                               |         | Comma-separated             |
| `DATA_DIR`                                            | `/data` | SQLite database location    |
| `PORT`                                                | `8080`  |                             |
| `LOG_LEVEL`                                           | `info`  |                             |
| `RATE_LIMIT_PER_MINUTE`                               | `120`   | MCP requests per token      |
| `TOOL_TIMEOUT_MS`                                     | `30000` | Per tool call               |

Releases: push a `vX.Y.Z` tag to publish a versioned image.

## Develop

`pnpm dev` runs the API (reading `.env`, which needs a real or mock OIDC provider) and the Vite dev
server. For login through Vite, set `BASE_URL=http://localhost:5173`.

`pnpm lint`, `pnpm typecheck`, `pnpm test`. After changing the schema, run
`pnpm --filter @mcphub/server db:generate` and commit the migration.
