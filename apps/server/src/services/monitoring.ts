import type {
  ActivityEntry,
  AuditType,
  ClientStats,
  ConnectorStats,
  SourceStats,
  ToolOutcome,
  ToolStats,
  Usage,
  UsagePoint,
} from "@mcpberth/shared";
import { and, avg, count, desc, eq, gte, lt, max, min, ne, sql } from "drizzle-orm";
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "prom-client";
import type { Db } from "../db/index.js";
import { auditEvents, toolCalls, users } from "../db/schema.js";
import { type Caller, deviceOf } from "../mcp/caller.js";

export const RETENTION_DAYS = 90;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface ClientInfo {
  clientName?: string;
  clientVersion?: string;
}

export interface ToolCall extends Caller, ClientInfo {
  userId: string;
  connectorId: string;
  /** Name within the connector. */
  tool: string;
  /** Namespaced name the client called. */
  name: string;
  installId?: string;
  installName?: string;
  sessionId?: string;
  outcome: ToolOutcome;
  error?: string;
  durationMs: number;
}

export interface AuditEvent extends Caller, ClientInfo {
  userId?: string;
  type: AuditType;
  detail?: string;
}

const failures = sql<number>`sum(${toolCalls.outcome} != 'success')`;

export class Monitoring {
  readonly registry = new Registry();
  private readonly calls: Counter<"connector" | "tool" | "outcome">;
  private readonly duration: Histogram<"connector" | "tool">;
  private prunedAt = 0;

  constructor(
    private readonly db: Db,
    sessionCount: () => number,
  ) {
    const registers = [this.registry];
    collectDefaultMetrics({ register: this.registry });
    // Labels stay free of user and install ids, which would be unbounded and identifying.
    this.calls = new Counter({
      name: "mcpberth_tool_calls_total",
      help: "Tool calls by outcome",
      labelNames: ["connector", "tool", "outcome"],
      registers,
    });
    this.duration = new Histogram({
      name: "mcpberth_tool_call_duration_seconds",
      help: "Tool call duration",
      labelNames: ["connector", "tool"],
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
      registers,
    });
    new Gauge({
      name: "mcpberth_mcp_sessions",
      help: "Live MCP sessions",
      registers,
      collect() {
        this.set(sessionCount());
      },
    });
  }

  record(call: ToolCall, now = Date.now()) {
    // Skill and remote tool names are chosen by users, so they are not used as labels.
    const tool = ["skills", "custom-mcp"].includes(call.connectorId) ? "any" : call.tool;
    const labels = { connector: call.connectorId, tool };
    this.calls.inc({ ...labels, outcome: call.outcome });
    this.duration.observe(labels, call.durationMs / 1000);
    this.db
      .insert(toolCalls)
      .values({ ...call, error: call.error?.slice(0, 500), createdAt: now })
      .run();
    this.prune(now);
  }

  event(event: AuditEvent, now = Date.now()) {
    const { userId, type, detail, ip, userAgent, country, tokenName } = event;
    this.db
      .insert(auditEvents)
      .values({
        userId,
        type,
        detail: detail?.slice(0, 200),
        tokenName,
        clientName: event.clientName,
        clientVersion: event.clientVersion,
        userAgent,
        ip,
        country,
        createdAt: now,
      })
      .run();
    this.prune(now);
  }

  private prune(now: number) {
    if (now - this.prunedAt < HOUR) return;
    this.prunedAt = now;
    const cutoff = now - RETENTION_DAYS * DAY;
    this.db.delete(toolCalls).where(lt(toolCalls.createdAt, cutoff)).run();
    this.db.delete(auditEvents).where(lt(auditEvents.createdAt, cutoff)).run();
  }

  private within(days: number, userId?: string) {
    return and(
      gte(toolCalls.createdAt, Date.now() - days * DAY),
      userId ? eq(toolCalls.userId, userId) : undefined,
    );
  }

  /** Usage of one user, or of everyone when no user is given. */
  stats(days: number, userId?: string): ToolStats[] {
    return this.db
      .select({
        connectorId: toolCalls.connectorId,
        tool: toolCalls.tool,
        calls: count(),
        failures,
        avgMs: avg(toolCalls.durationMs).mapWith(Math.round),
        maxMs: max(toolCalls.durationMs).mapWith(Number),
      })
      .from(toolCalls)
      .where(this.within(days, userId))
      .groupBy(toolCalls.connectorId, toolCalls.tool)
      .orderBy(desc(count()))
      .all();
  }

  /** Calls over time: hourly for a day, otherwise daily, including empty periods. */
  private series(days: number, userId: string): UsagePoint[] {
    const size = days === 1 ? HOUR : DAY;
    const length = days === 1 ? 24 : days;
    const start = (Math.floor(Date.now() / size) - length + 1) * size;
    const bucket = sql<number>`cast((${toolCalls.createdAt} - ${start}) / ${size} as integer)`;
    const rows = this.db
      .select({ bucket, calls: count(), failures })
      .from(toolCalls)
      .where(and(gte(toolCalls.createdAt, start), eq(toolCalls.userId, userId)))
      .groupBy(bucket)
      .all();
    const found = new Map(rows.map((row) => [row.bucket, row]));
    return Array.from({ length }, (_, i) => ({
      at: start + i * size,
      calls: found.get(i)?.calls ?? 0,
      failures: found.get(i)?.failures ?? 0,
    }));
  }

  private byConnector(days: number, userId: string): ConnectorStats[] {
    return this.db
      .select({
        connectorId: toolCalls.connectorId,
        name: sql<string>`coalesce(${toolCalls.installName}, ${toolCalls.connectorId})`,
        calls: count(),
        failures,
        avgMs: avg(toolCalls.durationMs).mapWith(Math.round),
        lastAt: max(toolCalls.createdAt).mapWith(Number),
      })
      .from(toolCalls)
      .where(this.within(days, userId))
      .groupBy(toolCalls.connectorId, toolCalls.installId)
      .orderBy(desc(count()))
      .all();
  }

  private clients(days: number, userId: string): ClientStats[] {
    return this.db
      .select({
        name: toolCalls.clientName,
        version: toolCalls.clientVersion,
        calls: count(),
        failures,
        lastAt: max(toolCalls.createdAt).mapWith(Number),
      })
      .from(toolCalls)
      .where(this.within(days, userId))
      .groupBy(toolCalls.clientName, toolCalls.clientVersion)
      .orderBy(desc(count()))
      .limit(20)
      .all();
  }

  /** Each distinct combination of token, address and client that made calls. */
  private sources(days: number, userId: string): SourceStats[] {
    return this.db
      .select({
        tokenName: toolCalls.tokenName,
        ip: toolCalls.ip,
        country: toolCalls.country,
        clientName: toolCalls.clientName,
        userAgent: toolCalls.userAgent,
        calls: count(),
        firstAt: min(toolCalls.createdAt).mapWith(Number),
        lastAt: max(toolCalls.createdAt).mapWith(Number),
      })
      .from(toolCalls)
      .where(this.within(days, userId))
      .groupBy(toolCalls.tokenId, toolCalls.ip, toolCalls.clientName, toolCalls.userAgent)
      .orderBy(desc(max(toolCalls.createdAt)))
      .limit(30)
      .all()
      .map((row) => ({ ...row, device: deviceOf(row.userAgent) }));
  }

  usage(days: number, userId: string): Usage {
    const recentFailures = this.db
      .select({
        name: toolCalls.name,
        outcome: toolCalls.outcome,
        error: toolCalls.error,
        durationMs: toolCalls.durationMs,
        createdAt: toolCalls.createdAt,
      })
      .from(toolCalls)
      .where(and(this.within(days, userId), ne(toolCalls.outcome, "success")))
      .orderBy(desc(toolCalls.createdAt), desc(toolCalls.id))
      .limit(20)
      .all();
    return {
      tools: this.stats(days, userId),
      recentFailures,
      series: this.series(days, userId),
      connectors: this.byConnector(days, userId),
      clients: this.clients(days, userId),
      sources: this.sources(days, userId),
    };
  }

  /**
   * Calls and events, newest first. Without a user this covers everyone, and leaves out error
   * messages since they can contain a user's data.
   */
  activity(options: { days: number; limit: number; userId?: string }): ActivityEntry[] {
    const { days, limit, userId } = options;
    const since = Date.now() - days * DAY;
    const calls = this.db
      .select({ call: toolCalls, email: users.email })
      .from(toolCalls)
      .innerJoin(users, eq(users.id, toolCalls.userId))
      .where(this.within(days, userId))
      .orderBy(desc(toolCalls.createdAt), desc(toolCalls.id))
      .limit(limit)
      .all()
      .map(({ call, email }) => ({
        id: `call-${call.id}`,
        at: call.createdAt,
        type: "tool_call" as const,
        user: email,
        action: call.name,
        outcome: call.outcome,
        detail: userId ? call.error : null,
        durationMs: call.durationMs,
        tokenName: call.tokenName,
        clientName: call.clientName,
        clientVersion: call.clientVersion,
        userAgent: call.userAgent,
        device: deviceOf(call.userAgent),
        ip: call.ip,
        country: call.country,
      }));
    const events = this.db
      .select({ event: auditEvents, email: users.email })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.userId))
      .where(
        and(gte(auditEvents.createdAt, since), userId ? eq(auditEvents.userId, userId) : undefined),
      )
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
      .limit(limit)
      .all()
      .map(({ event, email }) => ({
        id: `event-${event.id}`,
        at: event.createdAt,
        type: event.type,
        user: email,
        action: null,
        outcome: null,
        detail: event.detail,
        durationMs: null,
        tokenName: event.tokenName,
        clientName: event.clientName,
        clientVersion: event.clientVersion,
        userAgent: event.userAgent,
        device: deviceOf(event.userAgent),
        ip: event.ip,
        country: event.country,
      }));
    return [...calls, ...events].sort((a, b) => b.at - a.at).slice(0, limit);
  }
}
