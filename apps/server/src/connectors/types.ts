import type { FieldOptions, OAuthStatus, SignInInput, SignInStep } from "@mcpberth/shared";
import type { z } from "zod";

export type { SignInStep };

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
  allowedServers: string[];
}

export interface InstallContext {
  telegramApp?: TelegramApp;
  /** The operator's OAuth client for this connector's provider, if configured. */
  oauthClient?: OAuthClient;
  /** Server addresses the operator allows connectors to call. */
  allowedServers: string[];
  installId: string;
  /** Non-secret config values. */
  config: Record<string, string | number | boolean>;
  getSecret(key: string): string | undefined;
  setSecret(key: string, value: string | null): void;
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
  /** Short points that set this connector apart, shown in the catalog. */
  highlights?: string[];
  docsUrl?: string;
  /** Talks to servers the operator lists, and is unavailable without any. */
  usesAllowedServers?: boolean;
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
    step(ctx: InstallContext, input: SignInInput): Promise<SignInStep>;
    signOut(ctx: InstallContext): Promise<void>;
    secretKeys: string[];
  };
  options?(ctx: InstallContext): Promise<FieldOptions>;
  tools(ctx: InstallContext): ToolDefinition[];
  healthcheck?(ctx: InstallContext): Promise<void>;
}

/** An error whose message is safe and useful to show to the user. */
export class ConnectorError extends Error {}
