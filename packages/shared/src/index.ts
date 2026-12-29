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
  /** An OAuth account is linked. Always false for connectors without OAuth. */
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
  /** An app connected over OAuth rather than a token the user created. */
  app: boolean;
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

export interface Usage {
  tools: ToolStats[];
  recentFailures: ToolFailure[];
}

export const consentSchema = z.object({ approve: z.boolean() });

export interface ConsentRequest {
  clientName: string;
  redirectHost: string;
}
