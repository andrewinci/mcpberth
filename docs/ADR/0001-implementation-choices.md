# 0001 — Choices made while implementing the v1 spec

- **Tool list per request.** Built from the database on every `tools/list` and `tools/call`, not
  cached per session, so changes apply immediately.
- **Tool namespace.** A sole install of a connector uses the connector id; otherwise the slugified
  display name. Adding a second install therefore renames the first one's tools.
- **Disconnect endpoint.** `POST /api/installs/:id/oauth/disconnect` was added for the UI.
- **Password login** covers one env-configured admin, stored as a user with issuer `local`. Removing
  or renaming it disables that account's sessions and tokens; changing only the password does not.
- **Users** are keyed on (issuer, subject). Logins with `email_verified: false` are refused.
- **Allowlists** are re-checked on every request, including token-authenticated ones.
- **UI components** are a few hand-written Tailwind components rather than generated shadcn/ui.
- **`ConnectorError`** marks messages that are safe to show; other errors are only logged.
- **Sessions** are stateless cookies, so signing out cannot invalidate a stolen cookie before it
  expires.
- **MCP sessions** are bound to the token that opened them, capped at 20 per token.
- **TypeScript 6**, because the lint tooling does not support 7 yet.
