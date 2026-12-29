import type { OAuthStatus } from "@mcpberth/shared";
import type { z } from "zod";

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

export interface InstallContext {
  /** The operator's OAuth client for this connector's provider, if configured. */
  sharedClient?: OAuthClient;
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
  name: string;
  description: string;
  input: z.ZodObject;
  handler(input: never): Promise<unknown>;
}

export function defineTool<S extends z.ZodObject>(tool: {
  name: string;
  description: string;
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
  docsUrl?: string;
  /**
   * Fields with `.meta({ secret: true })` are encrypted and write-only. Fields with
   * `.meta({ oauthClient: true })` override the shared OAuth client: set all of them or none.
   */
  configSchema: z.ZodObject;
  oauth?: {
    /** Connectors of one provider share a redirect URI and the operator's OAuth client. */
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
  tools(ctx: InstallContext): ToolDefinition[];
  healthcheck?(ctx: InstallContext): Promise<void>;
}

/** An error whose message is safe and useful to show to the user. */
export class ConnectorError extends Error {}
