# mcpberth

Self-hosted multi-user MCP proxy: one URL + token per user, many connectors.

Sign in with a password or your OIDC provider, install connectors from the catalog (currently
[Google Calendar](docs/google-calendar.md)), create a token, and paste the endpoint into your LLM
client. See [docs/SPEC.md](docs/SPEC.md) for the design.

## Try it

```sh
docker run --rm -p 8080:8080 -v mcpberth-data:/data \
  -e BASE_URL=http://localhost:8080 \
  -e ADMIN_USERNAME=admin -e ADMIN_PASSWORD=change-me-please \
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
  and `/sse`.
- Behind an identity-aware proxy, exempt `/mcp`, `/sse` and `/messages`; the token is the auth there.
- With no `ALLOWED_EMAILS` or `ALLOWED_EMAIL_DOMAINS`, anyone your provider accepts can sign in.

| Variable                                              | Default | Notes                        |
| ----------------------------------------------------- | ------- | ---------------------------- |
| `BASE_URL`                                            |         | Required. Public URL         |
| `MCPBERTH_ENCRYPTION_KEY`                             |         | Required. 32 bytes, base64   |
| `SESSION_SECRET`                                      |         | Required. At least 32 chars  |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` |         | OIDC login, set all or none  |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD`                    |         | Password login for one admin |
| `ADMIN_EMAILS`, `ALLOWED_EMAILS`                      |         | Comma-separated              |
| `ALLOWED_EMAIL_DOMAINS`                               |         | Comma-separated              |
| `DATA_DIR`                                            | `/data` | SQLite database location     |
| `PORT`                                                | `8080`  |                              |
| `LOG_LEVEL`                                           | `info`  |                              |
| `RATE_LIMIT_PER_MINUTE`                               | `120`   | MCP requests per token       |
| `TOOL_TIMEOUT_MS`                                     | `30000` | Per tool call                |

Releases: push a `vX.Y.Z` tag to publish a versioned image.

## Develop

`pnpm dev` runs the API (reading `.env`, which needs the variables above; a password login is enough) and the Vite dev
server. For login through Vite, set `BASE_URL=http://localhost:5173`.

`pnpm lint`, `pnpm typecheck`, `pnpm test`. After changing the schema, run
`pnpm --filter @mcpberth/server db:generate` and commit the migration.
