import type { InstallStatus } from "@mcpberth/shared";
import { and, asc, eq } from "drizzle-orm";
import { configFields, connectors, unavailableReason } from "../connectors/registry.js";
import { type Connector, ConnectorError, type ConnectorSettings } from "../connectors/types.js";
import type { InstallContext } from "../connectors/types.js";
import type { SecretBox } from "../crypto.js";
import type { Db } from "../db/index.js";
import { installs, installSecrets, users } from "../db/schema.js";

export type InstallRow = typeof installs.$inferSelect;

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

export class Installs {
  constructor(
    private readonly db: Db,
    private readonly box: SecretBox,
    private readonly fetchImpl: typeof fetch,
    private readonly settings: ConnectorSettings,
  ) {}

  unavailable(connector: Connector): string | undefined {
    return unavailableReason(connector, this.settings);
  }

  list(userId: string): InstallRow[] {
    return this.db
      .select()
      .from(installs)
      .where(eq(installs.userId, userId))
      .orderBy(asc(installs.createdAt), asc(installs.id))
      .all();
  }

  get(userId: string, id: string): InstallRow | undefined {
    return this.db
      .select()
      .from(installs)
      .where(and(eq(installs.id, id), eq(installs.userId, userId)))
      .get();
  }

  /**
   * The tool namespace of each install: the connector id when it is the only install of that
   * connector, otherwise derived from the display name.
   */
  slugs(rows: InstallRow[]): Map<string, string> {
    const perConnector = new Map<string, number>();
    for (const row of rows) {
      perConnector.set(row.connectorId, (perConnector.get(row.connectorId) ?? 0) + 1);
    }
    // Reserved for the skills tool.
    const used = new Set<string>(["skills"]);
    const result = new Map<string, string>();
    for (const row of rows) {
      const fallback = slugify(row.connectorId);
      const base =
        perConnector.get(row.connectorId) === 1 && !connectors.get(row.connectorId)?.namedByInstall
          ? fallback
          : slugify(row.displayName) || fallback;
      let slug = base;
      for (let n = 2; used.has(slug); n++) slug = `${base}_${n}`;
      used.add(slug);
      result.set(row.id, slug);
    }
    return result;
  }

  secretKeys(installId: string): string[] {
    return this.db
      .select({ key: installSecrets.key })
      .from(installSecrets)
      .where(eq(installSecrets.installId, installId))
      .all()
      .map((row) => row.key);
  }

  getSecret(installId: string, key: string): string | undefined {
    const row = this.db
      .select()
      .from(installSecrets)
      .where(and(eq(installSecrets.installId, installId), eq(installSecrets.key, key)))
      .get();
    return row && this.box.decrypt(row.ciphertext, `${installId}:${key}`);
  }

  setSecret(installId: string, key: string, value: string | null): void {
    if (value === null) {
      this.db
        .delete(installSecrets)
        .where(and(eq(installSecrets.installId, installId), eq(installSecrets.key, key)))
        .run();
      return;
    }
    const ciphertext = this.box.encrypt(value, `${installId}:${key}`);
    this.db
      .insert(installSecrets)
      .values({ installId, key, ciphertext })
      .onConflictDoUpdate({
        target: [installSecrets.installId, installSecrets.key],
        set: { ciphertext },
      })
      .run();
  }

  context(row: InstallRow, signal: AbortSignal): InstallContext {
    return {
      installId: row.id,
      oauthClient:
        this.settings.oauthClients[connectors.get(row.connectorId)?.oauth?.provider ?? ""],
      telegramApp: this.settings.telegramApp,
      checkOutbound: (url) => {
        if (this.settings.egress && !this.settings.egress.allowsUrl(url)) {
          const { host } = new URL(url);
          throw new ConnectorError(
            `${host} is not in OUTBOUND_ALLOWED_HOSTS. Ask your administrator to add it.`,
          );
        }
      },
      discovered: row.discovered ?? undefined,
      config: row.configJson,
      getSecret: (key) => this.getSecret(row.id, key),
      setSecret: (key, value) => this.setSecret(row.id, key, value),
      listSecrets: () => this.secretKeys(row.id),
      fetch: this.fetchImpl,
      signal,
    };
  }

  status(row: InstallRow, connector: Connector): InstallStatus {
    if (this.unavailable(connector)) return "unavailable";
    if (!row.enabled) return "disabled";
    const secrets = new Set(this.secretKeys(row.id));
    const missing = configFields(connector).some(
      (field) =>
        field.required &&
        (field.secret ? !secrets.has(field.key) : row.configJson[field.key] === undefined),
    );
    if (missing) return "needs_config";
    const account = connector.oauth ?? connector.signIn;
    if (!account) return "ready";
    try {
      return account.status(this.context(row, AbortSignal.timeout(5_000)));
    } catch {
      return "error";
    }
  }

  isConnected(row: InstallRow, connector: Connector): boolean {
    const account = connector.oauth ?? connector.signIn;
    if (!account || this.unavailable(connector)) return false;
    return account.status(this.context(row, AbortSignal.timeout(5_000))) === "connected";
  }

  /** Enabled installs, of any user, that keep a connection open. */
  resumable() {
    return this.db
      .select({ row: installs, user: users })
      .from(installs)
      .innerJoin(users, eq(users.id, installs.userId))
      .where(eq(installs.enabled, true))
      .all()
      .flatMap(({ row, user }) => {
        const connector = connectors.get(row.connectorId);
        return connector?.signIn?.resume ? [{ row, user, connector }] : [];
      });
  }

  /** Enabled installs whose connector can be used. */
  active(userId: string) {
    const rows = this.list(userId);
    const slugs = this.slugs(rows);
    return rows.flatMap((row) => {
      const connector = connectors.get(row.connectorId);
      return connector && row.enabled && !this.unavailable(connector)
        ? [{ row, connector, slug: slugs.get(row.id)! }]
        : [];
    });
  }
}
