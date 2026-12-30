import type { AuditType, ToolOutcome } from "@mcpberth/shared";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    oidcIssuer: text("oidc_issuer").notNull(),
    oidcSubject: text("oidc_subject").notNull(),
    email: text("email").notNull(),
    name: text("name"),
    isAdmin: integer("is_admin", { mode: "boolean" }).notNull(),
    createdAt: integer("created_at").notNull(),
    lastLoginAt: integer("last_login_at").notNull(),
    /** Sessions signed in under an earlier value are no longer accepted. */
    sessionEpoch: integer("session_epoch").notNull().default(0),
  },
  (t) => [uniqueIndex("users_identity").on(t.oidcIssuer, t.oidcSubject)],
);

export const installs = sqliteTable(
  "installs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    connectorId: text("connector_id").notNull(),
    displayName: text("display_name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    configJson: text("config_json", { mode: "json" })
      .$type<Record<string, string | number | boolean>>()
      .notNull(),
    // Disabled rather than enabled tools are stored, so that new tools start out on.
    disabledTools: text("disabled_tools", { mode: "json" }).$type<string[]>().notNull().default([]),
    // Tools reported by the service itself, for connectors that discover them.
    discovered: text("discovered", { mode: "json" }).$type<unknown[]>(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("installs_user").on(t.userId)],
);

export const installSecrets = sqliteTable(
  "install_secrets",
  {
    installId: text("install_id")
      .notNull()
      .references(() => installs.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    ciphertext: text("ciphertext").notNull(),
  },
  (t) => [primaryKey({ columns: [t.installId, t.key] })],
);

export const tokens = sqliteTable(
  "tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    prefix: text("prefix").notNull(),
    lastUsedAt: integer("last_used_at"),
    createdAt: integer("created_at").notNull(),
    revokedAt: integer("revoked_at"),
    /** Null never expires. */
    expiresAt: integer("expires_at"),
  },
  (t) => [index("tokens_user").on(t.userId)],
);

export const oauthStates = sqliteTable("oauth_states", {
  state: text("state").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  installId: text("install_id")
    .notNull()
    .references(() => installs.id, { onDelete: "cascade" }),
  codeVerifier: text("code_verifier").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

// No foreign key to installs, so that history survives deleting one. Arguments and results are
// deliberately not recorded.
export const toolCalls = sqliteTable(
  "tool_calls",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    connectorId: text("connector_id").notNull(),
    tool: text("tool").notNull(),
    name: text("name").notNull(),
    outcome: text("outcome").$type<ToolOutcome>().notNull(),
    error: text("error"),
    durationMs: integer("duration_ms").notNull(),
    installId: text("install_id"),
    installName: text("install_name"),
    // Who and from where. The client name and version are what the client says about itself.
    tokenId: text("token_id"),
    tokenName: text("token_name"),
    clientName: text("client_name"),
    clientVersion: text("client_version"),
    userAgent: text("user_agent"),
    ip: text("ip"),
    country: text("country"),
    sessionId: text("session_id"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("tool_calls_user").on(t.userId, t.createdAt),
    index("tool_calls_created").on(t.createdAt),
  ],
);

/** Security-relevant things that are not tool calls. */
export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // Null when nobody could be identified, such as a failed sign-in.
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AuditType>().notNull(),
    detail: text("detail"),
    tokenName: text("token_name"),
    clientName: text("client_name"),
    clientVersion: text("client_version"),
    userAgent: text("user_agent"),
    ip: text("ip"),
    country: text("country"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("audit_events_user").on(t.userId, t.createdAt),
    index("audit_events_created").on(t.createdAt),
  ],
);

export const skills = sqliteTable(
  "skills",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull(),
    instructions: text("instructions").notNull(),
    /** Listed in every user's catalog, to be copied. */
    shared: integer("shared", { mode: "boolean" }).notNull().default(false),
    /** The catalog skill this is a copy of. */
    sourceId: text("source_id"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [uniqueIndex("skills_user_name").on(t.userId, t.name)],
);
