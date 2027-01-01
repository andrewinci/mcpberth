import { z } from "zod";

export const createInstallSchema = z.object({
  connectorId: z.string().min(1),
  displayName: z.string().trim().min(1).max(60).optional(),
});

export const updateInstallSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  enabled: z.boolean().optional(),
  /** Names within the connector, without the install's prefix. */
  disabledTools: z.array(z.string()).max(200).optional(),
  config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});

export const createTokenSchema = z.object({
  /** Null never expires. */
  expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]).default(90),
  name: z.string().trim().min(1).max(60),
});

export type OAuthStatus = "connected" | "disconnected" | "error";
export type InstallStatus = OAuthStatus | "ready" | "needs_config" | "disabled" | "unavailable";

export interface Me {
  id: string;
  email: string;
  name: string | null;
  isAdmin: boolean;
  baseUrl: string;
}

export interface ConfigField {
  key: string;
  label: string;
  type: "string" | "number" | "boolean";
  description?: string;
  required: boolean;
  secret: boolean;
  /** Choices are loaded from the connected account. */
  dynamicOptions: boolean;
}

export interface FieldOption {
  value: string;
  label: string;
}

/** Choices per config field key. */
export type FieldOptions = Record<string, FieldOption[]>;

export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  icon: string;
  category: ConnectorCategory;
  highlights?: string[];
  /** Connected by signing in on the install page. */
  signIn: boolean;
  docsUrl?: string;
  fields: ConfigField[];
  oauthRedirectUri?: string;
  /** Why the server's configuration prevents using this connector. */
  unavailable?: string;
}

export interface Install {
  id: string;
  connectorId: string;
  displayName: string;
  slug: string;
  enabled: boolean;
  status: InstallStatus;
  createdAt: number;
}

export interface InstallTool {
  /** Name within the connector. */
  name: string;
  /** Namespaced name that clients see. */
  fullName: string;
  description: string;
  enabled: boolean;
}

export interface InstallDetail extends Install {
  /** An account is linked. Always false for connectors without one. */
  connected: boolean;
  config: Record<string, string | number | boolean>;
  secretsSet: string[];
  tools: InstallTool[];
  connector: CatalogEntry;
}

export interface TestResult {
  ok: boolean;
  message: string;
}

export interface Token {
  id: string;
  name: string;
  prefix: string;
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
}

export interface CreatedToken extends Token {
  token: string;
}

export interface AdminUser {
  id: string;
  email: string;
  name: string | null;
  isAdmin: boolean;
  createdAt: number;
  lastLoginAt: number;
  installCount: number;
}

export interface AdminHealth {
  version: string;
  database: boolean;
  uptimeSeconds: number;
  users: number;
  installs: number;
  mcpSessions: number;
}

export const passwordLoginSchema = z.object({
  username: z.string().max(200),
  password: z.string().max(200),
});

export interface AuthMethods {
  oidc: boolean;
  password: boolean;
}

export type ToolOutcome = "success" | "invalid_input" | "error" | "timeout" | "internal_error";

export interface ToolStats {
  connectorId: string;
  tool: string;
  calls: number;
  failures: number;
  avgMs: number;
  maxMs: number;
}

export interface ToolFailure {
  name: string;
  outcome: ToolOutcome;
  error: string | null;
  durationMs: number;
  createdAt: number;
}

export interface UsagePoint {
  /** Start of the hour or day. */
  at: number;
  calls: number;
  failures: number;
}

export interface ConnectorStats {
  connectorId: string;
  /** Install name. */
  name: string;
  calls: number;
  failures: number;
  avgMs: number;
  lastAt: number;
}

export interface ClientStats {
  /** As reported by the client itself. */
  name: string | null;
  version: string | null;
  calls: number;
  failures: number;
  lastAt: number;
}

export interface SourceStats {
  tokenName: string | null;
  ip: string | null;
  country: string | null;
  clientName: string | null;
  userAgent: string | null;
  device: string | null;
  calls: number;
  firstAt: number;
  lastAt: number;
}

export interface Usage {
  series: UsagePoint[];
  connectors: ConnectorStats[];
  clients: ClientStats[];
  sources: SourceStats[];
  tools: ToolStats[];
  recentFailures: ToolFailure[];
}

export const signInSchema = z.union([
  z.object({ phone: z.string().regex(/^\+\d{6,15}$/, "Use the form +441234567890") }),
  z.object({ code: z.string().trim().min(3).max(10) }),
  z.object({ password: z.string().min(1).max(200) }),
  /** The user says they have entered the link code on their phone. */
  z.object({ confirm: z.literal(true) }),
]);

export type SignInInput = z.output<typeof signInSchema>;
export type SignInStep = "code_required" | "password_required" | "link_required" | "connected";

export interface SignInResult {
  step: SignInStep;
  /** To be entered in the service's own app, for `link_required`. */
  linkCode?: string;
}

export type AuditType =
  | "mcp_connected"
  | "mcp_auth_failed"
  | "login"
  | "login_failed"
  | "logout"
  | "token_created"
  | "token_revoked"
  | "install_added"
  | "install_changed"
  | "install_removed"
  | "account_connected"
  | "account_disconnected"
  | "skill_saved"
  | "skill_removed";

export interface ActivityEntry {
  id: string;
  at: number;
  type: AuditType | "tool_call";
  /** Email of the user, when known. */
  user: string | null;
  /** The tool or prompt called. */
  action: string | null;
  outcome: ToolOutcome | null;
  detail: string | null;
  durationMs: number | null;
  tokenName: string | null;
  clientName: string | null;
  clientVersion: string | null;
  userAgent: string | null;
  device: string | null;
  ip: string | null;
  country: string | null;
}

export type ConnectorCategory =
  "email" | "calendar" | "messaging" | "files" | "media" | "developer";

export const categoryLabels: Record<ConnectorCategory, string> = {
  email: "Email",
  calendar: "Calendar & tasks",
  messaging: "Messaging",
  files: "Files & contacts",
  media: "Media",
  developer: "Developer & custom",
};

export const skillSchema = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,47}$/, "Lowercase letters, numbers and dashes"),
  description: z.string().trim().min(1).max(300),
  instructions: z.string().trim().min(1).max(50_000),
  shared: z.boolean().optional(),
});

export type SkillInput = z.output<typeof skillSchema>;

export interface Skill {
  id: string;
  name: string;
  description: string;
  instructions: string;
  shared: boolean;
  /** The catalog skill this is a copy of. */
  sourceId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CatalogSkill {
  id: string;
  name: string;
  description: string;
  instructions: string;
  author: string;
  builtin: boolean;
  mine: boolean;
  added: boolean;
}
