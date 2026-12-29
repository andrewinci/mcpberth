import type { CatalogEntry, ConfigField } from "@mcpberth/shared";
import { z } from "zod";
import { echo } from "./echo.js";
import { googleCalendar } from "./google-calendar.js";
import type { Connector } from "./types.js";

export const connectors: ReadonlyMap<string, Connector> = new Map(
  [googleCalendar, echo].map((connector) => [connector.id, connector]),
);

/** With a shared client, the fields overriding it become optional. */
export function configFields(connector: Connector, hasSharedClient: boolean): ConfigField[] {
  return Object.entries(connector.configSchema.shape).map(([key, field]) => {
    const schema = field as z.ZodType;
    const optional = schema instanceof z.ZodOptional;
    // Metadata is attached to the outermost schema, so read it before unwrapping.
    const meta = (schema.meta() ?? {}) as {
      title?: string;
      description?: string;
      secret?: boolean;
      oauthClient?: boolean;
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
      required: meta.oauthClient ? !hasSharedClient : !optional,
      oauthClient: meta.oauthClient === true,
      secret: meta.secret === true,
    };
  });
}

export function redirectUri(baseUrl: string, connector: Connector): string {
  return `${baseUrl}/oauth/callback/${connector.oauth!.provider}`;
}

export function catalogEntry(
  baseUrl: string,
  connector: Connector,
  hasSharedClient: boolean,
): CatalogEntry {
  return {
    id: connector.id,
    name: connector.name,
    description: connector.description,
    icon: connector.icon,
    docsUrl: connector.docsUrl,
    fields: configFields(connector, hasSharedClient),
    sharedOAuthClient: hasSharedClient,
    oauthRedirectUri: connector.oauth ? redirectUri(baseUrl, connector) : undefined,
  };
}
