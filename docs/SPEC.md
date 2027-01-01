# mcpberth — Specification

Status: **draft v0.1** — to be approved before implementation starts.

## 1. Purpose

mcpberth is a self-hosted, multi-user **MCP proxy/aggregator**. Each user logs in via OIDC (or a password, for the admin),
installs connectors ("MCPs") from a built-in catalog with one click, configures them in a
web UI, and receives a **single MCP endpoint URL + bearer token** to paste into any LLM client
(Claude, Cursor, ChatGPT, etc.). All tools from all of that user's installed MCPs are exposed
through that one endpoint.

The first connector shipped is **Google Calendar**.

## 2. Goals / non-goals

**Goals (v1)**
- Single Docker image, single process, SQLite on a volume. Zero external dependencies at runtime.
- Generic OIDC login (any standards-compliant provider), and an env-configured admin password login.
- Catalog of built-in connectors; per-user install + configuration.
- Per-user, multiple named revocable tokens.
- MCP server exposed over **Streamable HTTP** (`/mcp`) and **legacy SSE** (`/sse` + `/messages`).
- Google Calendar connector: list calendars, list/search events, create/update/delete events.
- CI: lint, typecheck, test, build and push image to GHCR on every push to `main` and on tags.

**Non-goals (v1)**
- Proxying arbitrary third-party remote/stdio MCP servers configured by users (future: "custom MCP" connector type).
- MCP resources/prompts (tools only in v1; the design does not preclude them).
- Horizontal scaling / multi-instance (SQLite, in-process state).
- Public self-registration flows beyond what the OIDC provider allows.

## 3. Personas

- **Operator**: deploys the container, sets env vars (OIDC, base URL, encryption key, admin emails).
- **Admin** (user whose email is in `ADMIN_EMAILS`): everything a user can do, plus a read-only
  overview of users/installs and a health/diagnostics page.
- **User**: logs in, installs/configures connectors, manages tokens, uses the endpoint.

## 4. Architecture

```
┌────────────┐  OIDC   ┌───────────────────────────────────────────────┐
│  Browser   │◄───────►│  mcpberth (Node 22, single process)             │
│  (web UI)  │  /api   │                                               │
└────────────┘         │  Fastify                                      │
                       │   ├─ /api/*        REST for the UI (session)  │
┌────────────┐         │   ├─ /mcp          Streamable HTTP (token)    │
│ LLM client │ bearer  │   ├─ /sse,/messages legacy SSE (token)        │
│ (Claude…)  │◄───────►│   ├─ /oauth/*      connector OAuth callbacks  │
└────────────┘         │   └─ /*            static React SPA           │
                       │                                               │
                       │  Core                                         │
                       │   ├─ Connector registry (built-in catalog)    │
                       │   ├─ Aggregator: per-token tool namespace     │
                       │   ├─ Secret store (AES-256-GCM, SQLite)       │
                       │   └─ Drizzle ORM → SQLite (/data/mcpberth.db)   │
                       └───────────────────────────────────────────────┘
```

### 4.1 Tech stack
- **Runtime**: Node 22 LTS, TypeScript, ESM. Package manager: **pnpm** workspaces.
- **Server**: Fastify. MCP via `@modelcontextprotocol/sdk` (server, Streamable HTTP + SSE transports).
- **DB**: SQLite via `better-sqlite3` + **Drizzle ORM** (migrations committed; Postgres later is cheap).
- **Auth**: `openid-client` for OIDC (Authorization Code + PKCE). Encrypted cookie sessions.
- **UI**: React + Vite + TypeScript, Tailwind + shadcn/ui, TanStack Query. Built into `dist/public`, served by Fastify.
- **Validation**: Zod everywhere (env, API bodies, connector config schemas, tool inputs).
- **Tests**: Vitest (unit + API integration using in-memory SQLite). Playwright is out of scope for v1.
- **Lint/format**: ESLint + Prettier.

### 4.2 Repo layout
```
mcpberth/
  apps/server/          Fastify app, MCP endpoints, connectors
  apps/web/             React SPA
  packages/shared/      Zod schemas + types shared by server & web
  docs/SPEC.md          this file
  docs/ADR/             short decision records when something notable is decided
  .github/workflows/    ci.yml
  Dockerfile            multi-stage, final image: node:22-alpine, non-root, /data volume
```

## 5. Domain model

| Entity | Fields (abridged) |
|---|---|
| `users` | id, oidc_subject (unique per issuer), email, name, is_admin (derived at login), created_at, last_login_at |
| `installs` | id, user_id, connector_id (catalog key, e.g. `google-calendar`), display_name, enabled, disabled_tools, config_json (non-secret), created_at |
| `install_secrets` | install_id, key, ciphertext (AES-256-GCM w/ `MCPBERTH_ENCRYPTION_KEY`) — e.g. client_secret, refresh_token |
| `tokens` | id, user_id, name, token_hash (sha256), prefix (first 8 chars for display), last_used_at, created_at, revoked_at |
| `oauth_states` | state, user_id, install_id, code_verifier, expires_at — short-lived, for connector OAuth flows |
| `sessions` | handled by signed/encrypted cookie; no table in v1 |

Tokens look like `mb_<32 random base62 chars>`. Only the hash is stored; the plaintext is shown once.
Tokens expire after 90 days unless another lifetime is chosen. `POST /auth/logout-all` ends all of a
user's web sessions.

## 6. Connector model

A **connector** is a built-in TypeScript module registered in the catalog:

```ts
interface Connector {
  id: string;                 // "google-calendar"
  name: string; description: string; icon: string; docsUrl?: string;
  configSchema: ZodObject;    // rendered as a form in the UI (secret fields marked)
  oauth?: {                   // optional OAuth2 flow the user must complete after install
    authorize(install, redirectUri): URL;
    callback(install, code, redirectUri): Promise<SecretsToStore>;
    status(install): Promise<"connected" | "disconnected" | "error">;
  };
  tools(ctx: InstallContext): ToolDefinition[];   // name, description, zod input, handler
  healthcheck?(ctx): Promise<void>;
}
```

Users may install the **same connector multiple times** (e.g. two Google accounts); each install gets a
`display_name` and tools are namespaced by install slug: `gcal_work__list_events`. If a user has a
single install of a connector, the slug defaults to the connector id (`google_calendar__list_events`).

Tool naming follows MCP constraints (`^[a-zA-Z0-9_-]{1,64}$`).

### 6.1 Google Calendar connector (v1)

- **Client**: `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` serve all users. Without them Google
  connectors are listed as unavailable and cannot be installed. A connection is tied to the client
  that created it.
- **Config** (per user, per install): optional `default_calendar_id` (default `primary`), picked from the
  account's calendars, so only after connecting. No time zone setting: `list_events`, `create_event`
  and `update_event` take an optional `timeZone`, falling back to the Google account's.
- **OAuth**: user clicks **Connect** and completes
  Google consent (`https://www.googleapis.com/auth/calendar` scope, `access_type=offline`,
  `prompt=consent`). Refresh token stored encrypted. Redirect URI shown in the UI so the user can
  register it in their Google Cloud project: `${BASE_URL}/oauth/callback/google`.
- **Tools**:
  - `list_calendars()`
  - `list_events({ calendarId?, timeMin?, timeMax?, query?, maxResults? })` — defaults to the next 7 days
  - `get_event({ calendarId?, eventId })`
  - `create_event({ calendarId?, summary, start, end, description?, location?, attendees?, allDay? })`
  - `update_event({ calendarId?, eventId, ...partial fields })`
  - `delete_event({ calendarId?, eventId })`
  - `find_free_time({ calendarIds?, timeMin, timeMax, durationMinutes })` — wraps freebusy
- Implemented with plain `fetch` against the REST API (no heavy `googleapis` dependency). Automatic
  access-token refresh; on `invalid_grant` the install is marked `disconnected` and tools return a clear
  error telling the user to reconnect in the UI.

### 6.2 Other connectors
- **Gmail** (`gmail.modify`), **Google Drive** (`drive.readonly`, `drive.file`) and **Google Tasks**
  (`tasks`) share the Google client and OAuth flow. Connecting fails if a permission is unticked.
- **OpenCode**: sessions on an OpenCode V2 server over its HTTP API (basic auth). Each user sets their
  server URL and password on the install; redirects are refused.
- **Telegram**: a bot (token per user) reads recent messages sent to it and replies, optionally limited
  to allowed chats.
- **Telegram (your account)**: MTProto user session (mtcute) created by a phone, code and 2FA sign-in
  on the install page (`POST /api/installs/:id/sign-in`). Lists, reads, searches, sends and marks read;
  the last two start off. Disconnecting or deleting the install ends the session.
- **WhatsApp (your account)**: unofficial linked device (Baileys), linked with a phone-number code. It
  has no server-side history, so synced and incoming messages are stored encrypted with the install
  (200 per chat) and deleted on disconnect. Connections reopen when the server starts.
- **Apple iCloud** (Mail over IMAP/SMTP, Calendar over CalDAV, Contacts over CardDAV): per-user address
  and app-specific password, no operator setup. Requests only go to `icloud.com` hosts. `send_message`
  and `delete_contact` start off.
- Sending, deleting and prompting an OpenCode agent start switched off.

### 6.3 Catalog, custom MCP and skills
- Connectors have a category: email, calendar & tasks, messaging, files & contacts, media, developer & custom.
- **Custom MCP**: proxies the tools of a remote Streamable HTTP or SSE server, with an optional header.
  Tools are fetched on save and Test and stored with the install; later additions start off. Redirects
  and servers must be in `OUTBOUND_ALLOWED_HOSTS`.
- **Skills**: named Markdown instructions per user, exposed as a `skills__load` tool and as MCP
  prompts, with `skills__list` and `skills__save` (private only) tools. The catalog has built-in and user-shared skills; adding one copies it.

### 6.4 Observability and audit
- Each call records user, token, install, tool, outcome, duration, client name and version (as the
  client reports them), user agent, IP, country (from a trusted Cloudflare proxy) and session.
- Audit events record connections, rejected requests, sign-ins, and changes to tokens, installs and
  skills. Arguments and results are never stored. Both are kept for 90 days.

## 7. MCP endpoint behaviour

- Auth: `Authorization: Bearer mb_…`. Invalid/revoked → `401` with `WWW-Authenticate: Bearer`.
  `last_used_at` is updated (throttled to once/minute).
- Each token resolves to a user; the **tool list is the union of tools of all the user's enabled installs**,
  built fresh per session (`tools/list_changed` notification is sent to live sessions when installs change).
- Streamable HTTP at `POST/GET/DELETE /mcp` (stateful sessions with `Mcp-Session-Id`; JSON or SSE
  responses per spec). Legacy SSE at `GET /sse` + `POST /messages?sessionId=`.
- Tool errors from connectors are returned as MCP tool results with `isError: true` and a human message;
  never raw stack traces.
- Per-token rate limit (default 120 req/min) and a per-call timeout (default 30 s).
- Server info: `name: "mcpberth"`, version from package.json.

### 7.1 Monitoring
- Each tool call is recorded (user, tool, outcome, error message, duration) for 30 days. Arguments
  and results are never stored.
- Prometheus metrics carry connector, tool and outcome labels only, no user identifiers.

## 8. Authentication (web UI)

- **Generic OIDC** (Authorization Code + PKCE, discovery via `OIDC_ISSUER`). Claims used: `sub`, `email`,
  `name`. Email is required; login is refused without it.
- Any standards-compliant provider works (Keycloak, Authentik, Auth0, Google, Entra ID, …).
  Note: if the app sits behind an identity-aware proxy, `/mcp`, `/sse`, `/messages` must be exempted,
  since LLM clients can't do an interactive login; the bearer token is the auth there.
- **Password**: one admin account from `ADMIN_USERNAME` + `ADMIN_PASSWORD` (≥8 chars), limited to
  10 attempts per minute per IP. It works alongside OIDC or on its own; at least one must be set.
- Session: encrypted cookie (`@fastify/secure-session`), 7-day sliding expiry, `SameSite=Lax`, `Secure`
  when `BASE_URL` is https.
- Optional `ALLOWED_EMAIL_DOMAINS` / `ALLOWED_EMAILS` allowlists; `ADMIN_EMAILS` grants admin.

## 9. Web UI (pages)

1. **Login** — username/password form and/or an OIDC sign-in button, depending on configuration.
2. **Dashboard** — endpoint URL, then activity: call metrics per tool and recent failures over
   24 h / 7 d / 30 d.
3. **Connectors** — *Installed* (status badges) and *Catalog* (**Install** creates an install and
   opens its page).
4. **Install detail** — for OAuth connectors, connect first, then settings (default calendar is a
   searchable combobox); enable toggle, rename, "Test", a switch per tool, delete.
5. **Tokens** — create (name) → shows token once; list with prefix/last used; revoke. Client configs
   (OpenCode CLI, Claude Desktop, Cursor, generic JSON) filled with a new or pasted token, with
   optional Cloudflare Access service token headers and setup note.
6. **Admin** (admins only) — users list, install counts, version/health.

## 10. HTTP API (session-cookie authenticated unless noted)

```
GET    /api/me
GET    /api/catalog
GET    /api/installs
POST   /api/installs                 { connectorId, displayName? }
GET    /api/installs/:id
PATCH  /api/installs/:id             { displayName?, enabled?, disabledTools?, config? }   (secrets write-only;
                                     OAuth connectors accept config only when connected)
GET    /api/installs/:id/options     choices for fields loaded from the connected account
POST   /api/installs/:id/test
DELETE /api/installs/:id
GET    /api/installs/:id/oauth/start  → 302 to provider
GET    /oauth/callback/:provider      → provider redirects here → 302 back to install page
GET    /api/usage?days=             own tool call stats and recent failures
GET    /api/admin/usage?days=       (admin) stats across users, no error text
GET    /metrics                     Prometheus; bearer METRICS_TOKEN, 404 if unset
GET    /api/tokens
POST   /api/tokens                   { name } → { token } (plaintext once)
DELETE /api/tokens/:id
GET    /api/skills                   own skills; POST, PUT/DELETE /api/skills/:id
GET    /api/skills/catalog           built-in and shared; POST /api/skills/catalog/:id/add
GET    /api/activity?days=&limit=    own calls and events; /api/admin/activity for everyone
POST   /api/admin/skills/:id/unpublish (admin)
GET    /api/admin/users              (admin)
GET    /auth/login, /auth/callback, /auth/methods
POST   /auth/logout                 (X-Requested-With header)
POST   /auth/password                { username, password }
GET    /healthz  (no auth)   GET /readyz (no auth)
```

## 11. Configuration (env vars)

| Var | Required | Notes |
|---|---|---|
| `BASE_URL` | yes | Public URL, e.g. `https://mcp.example.com` |
| `MCPBERTH_ENCRYPTION_KEY` | yes | 32-byte base64; encrypts secrets at rest |
| `SESSION_SECRET` | yes | ≥32 chars |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | no* | admin password login |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | no* | *one login method is required; discovery via `${OIDC_ISSUER}/.well-known/openid-configuration` |
| `ADMIN_EMAILS` | no | comma-separated |
| `ALLOWED_EMAILS`, `ALLOWED_EMAIL_DOMAINS` | no | login allowlists |
| `DATA_DIR` | no | default `/data` |
| `PORT` | no | default `8080` |
| `TRUST_PROXY` | no | default `false`; `true` or proxy IPs/CIDRs behind a reverse proxy |
| `LOG_LEVEL` | no | default `info` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | no | Google OAuth client, both or neither; required for Google connectors |
| `TELEGRAM_API_ID`, `TELEGRAM_API_HASH` | no | required for the Telegram account connector |
| `OUTBOUND_ALLOWED_HOSTS` | no | `host:port` list; every outbound connection must match, none by default |
| `METRICS_TOKEN` | no | ≥16 chars; enables `/metrics` |

Startup fails fast with a readable message if required vars are missing or malformed.

## 12. Security

- Secrets encrypted at rest (AES-256-GCM, per-row random IV); never returned by the API after write.
- Tokens hashed; constant-time compare; shown once.
- CSRF: API mutations require `SameSite=Lax` cookie + custom header `X-Requested-With: mcpberth`.
- OAuth `state` + PKCE for both OIDC and connector flows; states expire in 10 min.
- Non-root container, read-only filesystem except `/data`.
- Dependency audit in CI (`pnpm audit --prod`, non-blocking warn in v1).

## 13. Delivery

- **Docker**: multi-stage build; final image `ghcr.io/andrewinci/mcpberth:{latest,sha-<short>,vX.Y.Z}`;
  `linux/amd64` + `linux/arm64`. `HEALTHCHECK` on `/healthz`.
- **CI (GitHub Actions)**: on PR → lint, typecheck, test, docker build (no push). On push to `main` →
  same + push `latest` and `sha-*`. On tag `v*` → push semver tags. Uses `GITHUB_TOKEN` with
  `packages: write`.
- **Releases**: `release-please` or manual tags (decide later; manual tags for v1).
- `.env.example` documented.

## 14. Milestones

1. **M0 – Skeleton**: monorepo, CI, Dockerfile, healthz, SPA hello page, image published to GHCR.
2. **M1 – Auth & tokens**: OIDC login, sessions, users table, tokens CRUD, dashboard.
3. **M2 – MCP core**: `/mcp` + `/sse` with token auth, aggregator, a trivial built-in `echo` connector for tests.
4. **M3 – Catalog & installs**: catalog page, install CRUD, schema-driven config forms, secret store.
5. **M4 – Google Calendar**: OAuth connect flow, tools, healthcheck, docs on creating the Google OAuth client.
6. **M5 – Polish**: admin page, rate limiting, README, release tagging.

Each milestone ends with a passing CI run and a pushed image.

## 15. Open questions

- None blocking. Future: custom remote-MCP connector (proxy arbitrary URLs), per-token tool subsets ("profiles"), MCP resources/prompts, Postgres.
