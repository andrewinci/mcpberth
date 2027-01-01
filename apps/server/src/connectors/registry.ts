import type { CatalogEntry, ConfigField } from "@mcpberth/shared";
import { z } from "zod";
import { confluence } from "./confluence.js";
import { customMcp } from "./custom-mcp.js";
import { echo } from "./echo.js";
import { gmail } from "./gmail.js";
import { googleCalendar } from "./google-calendar.js";
import { googleDrive } from "./google-drive.js";
import { googleTasks } from "./google-tasks.js";
import { icloudCalendar } from "./icloud-calendar.js";
import { icloudContacts } from "./icloud-contacts.js";
import { icloudMail } from "./icloud-mail.js";
import { jira } from "./jira.js";
import { opencode } from "./opencode.js";
import { seerr } from "./seerr.js";
import { telegram } from "./telegram.js";
import { telegramAccount } from "./telegram-account.js";
import type { Connector, ConnectorSettings } from "./types.js";
import { whatsapp } from "./whatsapp.js";

export const connectors: ReadonlyMap<string, Connector> = new Map(
  [
    googleCalendar,
    gmail,
    googleDrive,
    googleTasks,
    icloudMail,
    icloudCalendar,
    icloudContacts,
    jira,
    confluence,
    opencode,
    customMcp,
    telegram,
    telegramAccount,
    whatsapp,
    seerr,
    echo,
  ].map((connector) => [connector.id, connector]),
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
  settings: ConnectorSettings,
): string | undefined {
  const provider = connector.oauth?.provider;
  const missing =
    connector.usesTelegramApp && !settings.telegramApp
      ? ["TELEGRAM_API_ID", "TELEGRAM_API_HASH"]
      : provider && !settings.oauthClients[provider]
        ? providerEnv[provider]!
        : undefined;
  if (!missing) return undefined;
  const noun = missing.length > 1 ? "variables" : "variable";
  return `To enable this connector, set the ${missing.join(" and ")} environment ${noun} and restart mcpberth.`;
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
    category: connector.category,
    docsUrl: connector.docsUrl,
    highlights: connector.highlights,
    signIn: Boolean(connector.signIn),
    fields: configFields(connector),
    unavailable,
    oauthRedirectUri: connector.oauth ? redirectUri(baseUrl, connector) : undefined,
  };
}
