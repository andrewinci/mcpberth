import type { CatalogEntry, ConfigField } from "@mcpberth/shared";
import { z } from "zod";
import { echo } from "./echo.js";
import { googleCalendar } from "./google-calendar.js";
import type { Connector, OAuthClient } from "./types.js";

export const connectors: ReadonlyMap<string, Connector> = new Map(
  [googleCalendar, echo].map((connector) => [connector.id, connector]),
);

export function configFields(connector: Connector): ConfigField[] {
  return Object.entries(connector.configSchema.shape).map(([key, field]) => {
    const schema = field as z.ZodType;
    const optional = schema instanceof z.ZodOptional;
    // Metadata is attached to the outermost schema, so read it before unwrapping.
    const meta = (schema.meta() ?? {}) as {
      title?: string;
      description?: string;
      secret?: boolean;
      dynamicOptions?: boolean;
    };
    const inner = optional ? (schema.unwrap() as z.ZodType) : schema;
    return {
      key,
      label: meta.title ?? key,
      description: meta.description,
      type:
        inner instanceof z.ZodNumber
          ? "number"
          : inner instanceof z.ZodBoolean
            ? "boolean"
            : "string",
      required: !optional,
      secret: meta.secret === true,
      dynamicOptions: meta.dynamicOptions === true,
    };
  });
}

export function redirectUri(baseUrl: string, connector: Connector): string {
  return `${baseUrl}/oauth/callback/${connector.oauth!.provider}`;
}

/** Environment variables that configure each OAuth provider. */
const providerEnv: Record<string, string[]> = {
  google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
};

/** Why the connector cannot be used on this server, if it cannot. */
export function unavailableReason(
  connector: Connector,
  clients: Record<string, OAuthClient>,
): string | undefined {
  const provider = connector.oauth?.provider;
  if (!provider || clients[provider]) return undefined;
  return `To enable this connector, set the ${providerEnv[provider]!.join(" and ")} environment variables and restart mcpberth.`;
}

export function catalogEntry(
  baseUrl: string,
  connector: Connector,
  unavailable: string | undefined,
): CatalogEntry {
  return {
    id: connector.id,
    name: connector.name,
    description: connector.description,
    icon: connector.icon,
    docsUrl: connector.docsUrl,
    fields: configFields(connector),
    unavailable,
    oauthRedirectUri: connector.oauth ? redirectUri(baseUrl, connector) : undefined,
  };
}
