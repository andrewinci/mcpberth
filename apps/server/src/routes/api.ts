import { randomUUID } from "node:crypto";
import {
  type AdminHealth,
  type AuditType,
  createInstallSchema,
  createTokenSchema,
  skillSchema,
  signInSchema,
  type SignInResult,
  type Install,
  type InstallDetail,
  type Me,
  updateInstallSchema,
} from "@mcpberth/shared";
import { count, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import * as oidc from "openid-client";
import { z } from "zod";
import { catalogEntry, configFields, connectors, redirectUri } from "../connectors/registry.js";
import { type Connector, ConnectorError } from "../connectors/types.js";
import type { AppContext } from "../context.js";
import { installs as installsTable, oauthStates, users } from "../db/schema.js";
import { toolName } from "../mcp/aggregator.js";
import type { InstallRow } from "../services/installs.js";
import { RETENTION_DAYS } from "../services/monitoring.js";
import { SkillError } from "../services/skills.js";
import { version } from "../version.js";
import { callerOf } from "../mcp/caller.js";
import { currentUser } from "./auth.js";

class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, z.prettifyError(result.error));
  return result.data;
}

type ById = { Params: { id: string } };

export function apiRoutes(app: FastifyInstance, ctx: AppContext) {
  const { env, db, installs, tokens, sessions, skills, monitoring } = ctx;

  function audit(request: FastifyRequest, userId: string, type: AuditType, detail?: string) {
    monitoring.event({ userId, type, detail, ...callerOf(request, env.TRUST_PROXY) });
  }

  app.addHook("onRequest", async (request) => {
    const mutation = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (mutation && request.headers["x-requested-with"] !== "mcpberth") {
      throw new HttpError(403, "Missing X-Requested-With header");
    }
  });

  function requireUser(request: FastifyRequest) {
    const user = currentUser(ctx, request);
    if (!user) throw new HttpError(401, "Not logged in");
    return user;
  }

  function requireAdmin(request: FastifyRequest) {
    if (!requireUser(request).isAdmin) throw new HttpError(403, "Admins only");
  }

  function requireInstall(request: FastifyRequest<ById>) {
    const user = requireUser(request);
    const row = installs.get(user.id, request.params.id);
    const connector = row && connectors.get(row.connectorId);
    if (!row || !connector) throw new HttpError(404, "Install not found");
    return { user, row, connector };
  }

  const entry = (connector: Connector) =>
    catalogEntry(env.BASE_URL, connector, installs.unavailable(connector));

  function requireAvailable(connector: Connector) {
    const reason = installs.unavailable(connector);
    if (reason) throw new HttpError(400, reason);
  }

  function requireConnected(row: InstallRow, connector: Connector) {
    requireAvailable(connector);
    if (!installs.isConnected(row, connector)) {
      throw new HttpError(400, "Connect your account first");
    }
  }

  function present(row: InstallRow, connector: Connector, slug: string): Install {
    return {
      id: row.id,
      connectorId: row.connectorId,
      displayName: row.displayName,
      slug,
      enabled: row.enabled,
      status: installs.status(row, connector),
      createdAt: row.createdAt,
    };
  }

  function detail(userId: string, row: InstallRow, connector: Connector): InstallDetail {
    const slug = installs.slugs(installs.list(userId)).get(row.id)!;
    const tools = connector
      .tools(installs.context(row, AbortSignal.timeout(5_000)))
      .map((tool) => ({
        name: tool.name,
        fullName: toolName(slug, tool.name),
        description: tool.description,
        enabled: !row.disabledTools.includes(tool.name),
      }));
    return {
      ...present(row, connector, slug),
      connected: installs.isConnected(row, connector),
      config: row.configJson,
      secretsSet: installs
        .secretKeys(row.id)
        .filter((key) => configFields(connector).some((f) => f.secret && f.key === key)),
      tools,
      connector: entry(connector),
    };
  }

  app.get("/api/me", async (request): Promise<Me> => {
    const { id, email, name, isAdmin } = requireUser(request);
    return { id, email, name, isAdmin, baseUrl: env.BASE_URL };
  });

  app.get("/api/catalog", async (request) => {
    requireUser(request);
    return [...connectors.values()].map(entry);
  });

  app.get("/api/installs", async (request) => {
    const user = requireUser(request);
    const rows = installs.list(user.id);
    const slugs = installs.slugs(rows);
    return rows.flatMap((row) => {
      const connector = connectors.get(row.connectorId);
      return connector ? [present(row, connector, slugs.get(row.id)!)] : [];
    });
  });

  app.post("/api/installs", async (request, reply) => {
    const user = requireUser(request);
    const body = parse(createInstallSchema, request.body);
    const connector = connectors.get(body.connectorId);
    if (!connector) throw new HttpError(404, "Unknown connector");
    requireAvailable(connector);

    const names = new Set(installs.list(user.id).map((row) => row.displayName));
    let displayName = body.displayName ?? connector.name;
    if (!body.displayName) {
      for (let n = 2; names.has(displayName); n++) displayName = `${connector.name} ${n}`;
    }
    const row: InstallRow = {
      id: randomUUID(),
      userId: user.id,
      connectorId: connector.id,
      displayName,
      enabled: true,
      configJson: {},
      disabledTools: [],
      discovered: null,
      createdAt: Date.now(),
    };
    row.disabledTools = connector
      .tools(installs.context(row, AbortSignal.timeout(5_000)))
      .filter((tool) => tool.defaultDisabled)
      .map((tool) => tool.name);
    db.insert(installsTable).values(row).run();
    audit(request, user.id, "install_added", displayName);
    sessions.toolsChanged(user.id);
    return reply.code(201).send(detail(user.id, row, connector));
  });

  app.get<ById>("/api/installs/:id", async (request) => {
    const { user, row, connector } = requireInstall(request);
    return detail(user.id, row, connector);
  });

  app.patch<ById>("/api/installs/:id", async (request) => {
    const { user, row, connector } = requireInstall(request);
    const body = parse(updateInstallSchema, request.body);
    const fields = configFields(connector);
    const config = { ...row.configJson };
    const secrets: Record<string, string | null> = {};
    let credentialsChanged = false;

    if (body.config) {
      if (connector.oauth || connector.signIn) requireConnected(row, connector);
      // Omitted or blank secrets keep their stored value; null or blank clears a plain field.
      const merged: Record<string, unknown> = { ...config };
      for (const field of fields.filter((f) => f.secret)) {
        merged[field.key] = installs.getSecret(row.id, field.key);
      }
      for (const [key, value] of Object.entries(body.config)) {
        const field = fields.find((f) => f.key === key);
        if (!field) throw new HttpError(400, `Unknown config field: ${key}`);
        if (field.secret && value === "") continue;
        merged[key] = value === null || value === "" ? undefined : value;
      }
      const result = connector.configSchema.safeParse(merged);
      if (!result.success) throw new HttpError(400, z.prettifyError(result.error));
      const values = result.data as Record<string, string | number | boolean | undefined>;

      for (const field of fields) {
        const value = values[field.key];
        if (field.secret) {
          const next = value === undefined ? null : String(value);
          if (next !== (installs.getSecret(row.id, field.key) ?? null)) {
            secrets[field.key] = next;
            credentialsChanged = true;
          }
        } else {
          if (field.required && value !== config[field.key]) credentialsChanged = true;
          if (value === undefined) delete config[field.key];
          else config[field.key] = value;
        }
      }
    }

    if (body.disabledTools) {
      const known = new Set(
        connector.tools(installs.context(row, AbortSignal.timeout(5_000))).map((t) => t.name),
      );
      const unknown = body.disabledTools.find((name) => !known.has(name));
      if (unknown) throw new HttpError(400, `Unknown tool: ${unknown}`);
    }

    const updated: InstallRow = {
      ...row,
      displayName: body.displayName ?? row.displayName,
      enabled: body.enabled ?? row.enabled,
      configJson: config,
      disabledTools: body.disabledTools ? [...new Set(body.disabledTools)] : row.disabledTools,
    };
    db.transaction(() => {
      db.update(installsTable).set(updated).where(eq(installsTable.id, row.id)).run();
      // Tokens obtained with old credentials are useless with new ones.
      if (credentialsChanged) {
        for (const key of connector.oauth?.secretKeys ?? []) installs.setSecret(row.id, key, null);
      }
      for (const [key, value] of Object.entries(secrets)) installs.setSecret(row.id, key, value);
    });
    sessions.toolsChanged(user.id);
    audit(request, user.id, "install_changed", updated.displayName);
    if (body.config && connector.discover) {
      // A different address is a different server: what was found there before means nothing.
      if (config.url !== row.configJson.url) updated.discovered = null;
      await refreshTools(updated, connector).catch((error: unknown) => {
        if (!(error instanceof ConnectorError)) throw error;
        db.update(installsTable)
          .set({ discovered: updated.discovered })
          .where(eq(installsTable.id, row.id))
          .run();
      });
      sessions.toolsChanged(user.id);
    }
    return detail(user.id, updated, connector);
  });

  app.get<ById>("/api/installs/:id/options", async (request) => {
    const { row, connector } = requireInstall(request);
    if (!connector.options) return {};
    if (connector.oauth || connector.signIn) requireConnected(row, connector);
    try {
      const signal = AbortSignal.timeout(env.TOOL_TIMEOUT_MS);
      return await connector.options(installs.context(row, signal));
    } catch (error) {
      if (error instanceof ConnectorError) throw new HttpError(400, error.message);
      throw error;
    }
  });

  /**
   * Asks a service what tools it has. Tools that appear later start switched off, so a server
   * cannot slip new ones to the assistant unnoticed.
   */
  async function refreshTools(row: InstallRow, connector: Connector): Promise<number> {
    const signal = AbortSignal.timeout(env.TOOL_TIMEOUT_MS);
    const found = (await connector.discover!(installs.context(row, signal))) as { name: string }[];
    if (row.discovered) {
      const before = new Set((row.discovered as { name: string }[]).map((tool) => tool.name));
      const added = found.filter((tool) => !before.has(tool.name)).map((tool) => tool.name);
      row.disabledTools = [...new Set([...row.disabledTools, ...added])];
    }
    row.discovered = found;
    db.update(installsTable)
      .set({ discovered: found, disabledTools: row.disabledTools })
      .where(eq(installsTable.id, row.id))
      .run();
    return found.length;
  }

  /** Ends a signed-in session with the service, not only our copy of it. */
  async function signOut(row: InstallRow, connector: Connector) {
    if (!connector.signIn || installs.unavailable(connector)) return;
    const signal = AbortSignal.timeout(env.TOOL_TIMEOUT_MS);
    await connector.signIn.signOut(installs.context(row, signal));
  }

  app.post<ById>("/api/installs/:id/sign-in", async (request): Promise<SignInResult> => {
    const { user, row, connector } = requireInstall(request);
    if (!connector.signIn) throw new HttpError(400, "This connector has no sign-in");
    requireAvailable(connector);
    const input = parse(signInSchema, request.body);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new HttpError(400, "The service did not answer in time")),
        env.TOOL_TIMEOUT_MS,
      );
    });
    try {
      const context = installs.context(row, AbortSignal.timeout(env.TOOL_TIMEOUT_MS));
      const outcome = await Promise.race([connector.signIn.step(context, input), timeout]);
      const result = typeof outcome === "string" ? { step: outcome } : outcome;
      if (result.step === "connected") {
        audit(request, user.id, "account_connected", row.displayName);
        sessions.toolsChanged(user.id);
      }
      return result;
    } catch (error) {
      if (error instanceof ConnectorError) throw new HttpError(400, error.message);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  });

  app.delete<ById>("/api/installs/:id", async (request, reply) => {
    const { user, row, connector } = requireInstall(request);
    await signOut(row, connector);
    db.delete(installsTable).where(eq(installsTable.id, row.id)).run();
    audit(request, user.id, "install_removed", row.displayName);
    sessions.toolsChanged(user.id);
    return reply.code(204).send();
  });

  app.post<ById>("/api/installs/:id/test", async (request) => {
    const { user, row, connector } = requireInstall(request);
    requireAvailable(connector);
    if (connector.discover) {
      try {
        const found = await refreshTools(row, connector);
        sessions.toolsChanged(user.id);
        return { ok: true, message: `Connection works. Found ${found} tools.` };
      } catch (error) {
        if (error instanceof ConnectorError) return { ok: false, message: error.message };
        throw error;
      }
    }
    if (!connector.healthcheck) return { ok: true, message: "Nothing to test" };
    try {
      await connector.healthcheck(installs.context(row, AbortSignal.timeout(env.TOOL_TIMEOUT_MS)));
      return { ok: true, message: "Connection works" };
    } catch (error) {
      if (error instanceof ConnectorError) return { ok: false, message: error.message };
      request.log.error({ err: error }, "healthcheck failed");
      return { ok: false, message: "The test failed. Check the mcpberth logs." };
    }
  });

  app.get<ById>("/api/installs/:id/oauth/start", async (request, reply) => {
    const { user, row, connector } = requireInstall(request);
    if (!connector.oauth) throw new HttpError(400, "This connector does not use OAuth");
    requireAvailable(connector);
    const state = oidc.randomState();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    let url: URL;
    try {
      url = connector.oauth.authorize(installs.context(row, AbortSignal.timeout(5_000)), {
        redirectUri: redirectUri(env.BASE_URL, connector),
        state,
        codeChallenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
      });
    } catch (error) {
      if (error instanceof ConnectorError) throw new HttpError(400, error.message);
      throw error;
    }
    db.delete(oauthStates)
      .where(sql`${oauthStates.expiresAt} < ${Date.now()}`)
      .run();
    db.insert(oauthStates)
      .values({
        state,
        codeVerifier,
        userId: user.id,
        installId: row.id,
        expiresAt: Date.now() + 10 * 60_000,
      })
      .run();
    return reply.redirect(url.href);
  });

  app.post<ById>("/api/installs/:id/oauth/disconnect", async (request) => {
    const { user, row, connector } = requireInstall(request);
    await signOut(row, connector);
    audit(request, user.id, "account_disconnected", row.displayName);
    for (const key of connector.oauth?.secretKeys ?? []) installs.setSecret(row.id, key, null);
    // Choices made from this account's data mean nothing for the next one.
    const config = { ...row.configJson };
    for (const field of configFields(connector)) {
      if (field.dynamicOptions) delete config[field.key];
    }
    db.update(installsTable).set({ configJson: config }).where(eq(installsTable.id, row.id)).run();
    return detail(user.id, { ...row, configJson: config }, connector);
  });

  app.get<{
    Params: { provider: string };
    Querystring: { state?: string; code?: string; error?: string };
  }>("/oauth/callback/:provider", async (request, reply) => {
    const user = requireUser(request);
    const { state = "", code, error } = request.query;
    const pending = db.select().from(oauthStates).where(eq(oauthStates.state, state)).get();
    if (!pending || pending.userId !== user.id || pending.expiresAt < Date.now()) {
      throw new HttpError(400, "This authorization link is invalid or has expired");
    }
    db.delete(oauthStates).where(eq(oauthStates.state, state)).run();
    const row = installs.get(user.id, pending.installId);
    const connector = row && connectors.get(row.connectorId);
    if (!row || connector?.oauth?.provider !== request.params.provider) {
      throw new HttpError(400, "Install not found");
    }

    const back = (result: string) => reply.redirect(`/installs/${row.id}?oauth=${result}`);
    if (error || !code) return back("denied");
    try {
      const secrets = await connector.oauth.callback(
        installs.context(row, AbortSignal.timeout(env.TOOL_TIMEOUT_MS)),
        {
          code,
          codeVerifier: pending.codeVerifier,
          redirectUri: redirectUri(env.BASE_URL, connector),
        },
      );
      for (const [key, value] of Object.entries(secrets)) installs.setSecret(row.id, key, value);
    } catch (err) {
      request.log.warn({ err }, "connector OAuth failed");
      return back("failed");
    }
    audit(request, user.id, "account_connected", row.displayName);
    return back("connected");
  });

  const period = z.object({
    days: z.coerce.number().int().min(1).max(RETENTION_DAYS).default(7),
  });

  app.get("/api/usage", async (request) => {
    const user = requireUser(request);
    return ctx.monitoring.usage(parse(period, request.query).days, user.id);
  });

  // Totals only: error messages can contain a user's data.
  app.get("/api/admin/usage", async (request) => {
    requireAdmin(request);
    return ctx.monitoring.stats(parse(period, request.query).days);
  });

  function skillsChanged(userId: string) {
    sessions.toolsChanged(userId);
  }

  /** Turns the service's errors into responses. */
  function attempt<T>(action: () => T): T {
    try {
      return action();
    } catch (error) {
      if (error instanceof SkillError) throw new HttpError(error.statusCode, error.message);
      throw error;
    }
  }

  app.get("/api/skills", async (request) => skills.list(requireUser(request).id));

  app.get("/api/skills/catalog", async (request) => skills.catalog(requireUser(request).id));

  app.post("/api/skills", async (request, reply) => {
    const user = requireUser(request);
    const input = parse(skillSchema, request.body);
    const skill = attempt(() => skills.create(user.id, input));
    audit(request, user.id, "skill_saved", skill.name);
    skillsChanged(user.id);
    return reply.code(201).send(skill);
  });

  app.put<ById>("/api/skills/:id", async (request) => {
    const user = requireUser(request);
    const input = parse(skillSchema, request.body);
    const skill = attempt(() => skills.update(user.id, request.params.id, input));
    audit(request, user.id, "skill_saved", skill.name);
    skillsChanged(user.id);
    return skill;
  });

  app.delete<ById>("/api/skills/:id", async (request, reply) => {
    const user = requireUser(request);
    const skill = skills.get(user.id, request.params.id);
    if (!skill) throw new HttpError(404, "Skill not found");
    skills.remove(user.id, skill.id);
    audit(request, user.id, "skill_removed", skill.name);
    skillsChanged(user.id);
    return reply.code(204).send();
  });

  app.post<ById>("/api/skills/catalog/:id/add", async (request, reply) => {
    const user = requireUser(request);
    const skill = attempt(() => skills.add(user.id, request.params.id));
    audit(request, user.id, "skill_saved", skill.name);
    skillsChanged(user.id);
    return reply.code(201).send(skill);
  });

  // Takes a shared skill out of the catalog; copies people already added are theirs.
  app.post<ById>("/api/admin/skills/:id/unpublish", async (request, reply) => {
    requireAdmin(request);
    if (!skills.unpublish(request.params.id)) throw new HttpError(404, "Skill not found");
    return reply.code(204).send();
  });

  const activityQuery = period.extend({
    limit: z.coerce.number().int().min(1).max(1_000).default(200),
  });

  app.get("/api/activity", async (request) => {
    const user = requireUser(request);
    return monitoring.activity({ ...parse(activityQuery, request.query), userId: user.id });
  });

  app.get("/api/admin/activity", async (request) => {
    requireAdmin(request);
    return monitoring.activity(parse(activityQuery, request.query));
  });

  app.get("/api/tokens", async (request) => tokens.list(requireUser(request).id));

  app.post("/api/tokens", async (request, reply) => {
    const user = requireUser(request);
    const { name, expiresInDays } = parse(createTokenSchema, request.body);
    audit(request, user.id, "token_created", name);
    return reply.code(201).send(tokens.create(user.id, name, expiresInDays));
  });

  app.delete<ById>("/api/tokens/:id", async (request, reply) => {
    const user = requireUser(request);
    if (!tokens.revoke(user.id, request.params.id)) throw new HttpError(404, "Token not found");
    sessions.closeToken(request.params.id);
    audit(request, user.id, "token_revoked");
    return reply.code(204).send();
  });

  app.get("/api/admin/users", async (request) => {
    requireAdmin(request);
    return db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        isAdmin: users.isAdmin,
        createdAt: users.createdAt,
        lastLoginAt: users.lastLoginAt,
        installCount: count(installsTable.id),
      })
      .from(users)
      .leftJoin(installsTable, eq(installsTable.userId, users.id))
      .groupBy(users.id)
      .all();
  });

  app.get("/api/admin/health", async (request): Promise<AdminHealth> => {
    requireAdmin(request);
    return {
      version,
      database: true,
      uptimeSeconds: Math.round(process.uptime()),
      users: db.select({ n: count() }).from(users).get()!.n,
      installs: db.select({ n: count() }).from(installsTable).get()!.n,
      mcpSessions: sessions.size,
    };
  });
}
