import type {
  ConnectorCategory,
  FieldOptions,
  OAuthStatus,
  SignInInput,
  SignInResult,
  SignInStep,
} from "@mcpberth/shared";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { EgressPolicy } from "../net/egress.js";
import type { z } from "zod";

export type { SignInResult, SignInStep };

/** Identifies mcpberth to Telegram; obtained by the operator. */
export interface TelegramApp {
  apiId: number;
  apiHash: string;
}

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

/** What the operator's environment provides to connectors. */
export interface ConnectorSettings {
  telegramApp?: TelegramApp;
  oauthClients: Record<string, OAuthClient>;
  egress?: EgressPolicy;
}

export interface InstallContext {
  telegramApp?: TelegramApp;
  /** The operator's OAuth client for this connector's provider, if configured. */
  oauthClient?: OAuthClient;
  installId: string;
  /** Non-secret config values. */
  config: Record<string, string | number | boolean>;
  getSecret(key: string): string | undefined;
  setSecret(key: string, value: string | null): void;
  /** What `discover()` last returned. */
  discovered?: unknown;
  /** Explains, before connecting, that a URL the user chose is not allowed. */
  checkOutbound?(url: string): void;
  /** Keys of the secrets stored for this install. */
  listSecrets(): string[];
  fetch: typeof fetch;
  /** Aborted when the tool call times out. */
  signal: AbortSignal;
}

export interface ToolDefinition {
  /** Starts switched off on new installs. */
  defaultDisabled?: boolean;
  name: string;
  description: string;
  input: z.ZodObject;
  /** Sent to clients instead of the schema of `input`, for tools described by someone else. */
  inputSchema?: Record<string, unknown>;
  handler(input: never): Promise<unknown>;
}

export function defineTool<S extends z.ZodObject>(tool: {
  name: string;
  description: string;
  defaultDisabled?: boolean;
  input: S;
  handler(input: z.output<S>): Promise<unknown>;
}): ToolDefinition {
  return tool;
}

export type SecretsToStore = Record<string, string>;

export interface Connector {
  id: string;
  name: string;
  description: string;
  icon: string;
  category: ConnectorCategory;
  /** Every install is its own thing, so tools are named after the install. */
  namedByInstall?: boolean;
  /** Asks the service which tools it has; the answer is kept with the install. */
  discover?(ctx: InstallContext): Promise<unknown[]>;
  /** Short points that set this connector apart, shown in the catalog. */
  highlights?: string[];
  docsUrl?: string;
  /** Needs the operator's Telegram app credentials. */
  usesTelegramApp?: boolean;
  /** Releases open connections when the server stops. */
  close?(): void;
  /**
   * Fields with `.meta({ secret: true })` are encrypted and write-only. Fields with
   * `.meta({ dynamicOptions: true })` are picked from `options()`.
   *
   * Connectors with OAuth can only be configured once an account is connected.
   */
  configSchema: z.ZodObject;
  oauth?: {
    /**
     * Connectors of one provider share a redirect URI and the operator's OAuth client, and are
     * unavailable without it.
     */
    provider: string;
    authorize(
      ctx: InstallContext,
      params: { redirectUri: string; state: string; codeChallenge: string },
    ): URL;
    callback(
      ctx: InstallContext,
      params: { code: string; redirectUri: string; codeVerifier: string },
    ): Promise<SecretsToStore>;
    status(ctx: InstallContext): OAuthStatus;
    /** Secret keys removed on disconnect, or when the config changes. */
    secretKeys: string[];
  };
  /** A multi-step sign-in done on the install page, for services without OAuth. */
  signIn?: {
    status(ctx: InstallContext): OAuthStatus;
    step(ctx: InstallContext, input: SignInInput): Promise<SignInStep | SignInResult>;
    /** Reopens a signed-in connection when the server starts. */
    resume?(ctx: InstallContext): void;
    signOut(ctx: InstallContext): Promise<void>;
    secretKeys: string[];
  };
  options?(ctx: InstallContext): Promise<FieldOptions>;
  tools(ctx: InstallContext): ToolDefinition[];
  healthcheck?(ctx: InstallContext): Promise<void>;
}

/** A file a tool hands to the client, rather than a description of it. */
export class FileResult {
  constructor(
    readonly name: string,
    readonly mimeType: string,
    readonly data: Buffer,
  ) {}
}

/** An error whose message is safe and useful to show to the user. */
export class ConnectorError extends Error {}

/** A result passed on from another MCP server. */
export class McpResult {
  constructor(readonly result: CallToolResult) {}
}
