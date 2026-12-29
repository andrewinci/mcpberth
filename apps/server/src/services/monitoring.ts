import type { ToolOutcome, ToolStats, Usage } from "@mcpberth/shared";
import { and, avg, count, desc, eq, gte, lt, max, ne, sql } from "drizzle-orm";
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "prom-client";
import type { Db } from "../db/index.js";
import { toolCalls } from "../db/schema.js";

export const RETENTION_DAYS = 30;
const DAY = 86_400_000;

export interface ToolCall {
  userId: string;
  connectorId: string;
  /** Name within the connector. */
  tool: string;
  /** Namespaced name the client called. */
  name: string;
  outcome: ToolOutcome;
  error?: string;
  durationMs: number;
}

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
    const labels = { connector: call.connectorId, tool: call.tool };
    this.calls.inc({ ...labels, outcome: call.outcome });
    this.duration.observe(labels, call.durationMs / 1000);
    this.db
      .insert(toolCalls)
      .values({ ...call, error: call.error?.slice(0, 500), createdAt: now })
      .run();
    if (now - this.prunedAt >= 3_600_000) {
      this.prunedAt = now;
      this.db
        .delete(toolCalls)
        .where(lt(toolCalls.createdAt, now - RETENTION_DAYS * DAY))
        .run();
    }
  }

  /** Usage of one user, or of everyone when no user is given. */
  stats(days: number, userId?: string): ToolStats[] {
    return this.db
      .select({
        connectorId: toolCalls.connectorId,
        tool: toolCalls.tool,
        calls: count(),
        failures: sql<number>`sum(${toolCalls.outcome} != 'success')`,
        avgMs: avg(toolCalls.durationMs).mapWith(Math.round),
        maxMs: max(toolCalls.durationMs).mapWith(Number),
      })
      .from(toolCalls)
      .where(
        and(
          gte(toolCalls.createdAt, Date.now() - days * DAY),
          userId ? eq(toolCalls.userId, userId) : undefined,
        ),
      )
      .groupBy(toolCalls.connectorId, toolCalls.tool)
      .orderBy(desc(count()))
      .all();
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
      .where(
        and(
          eq(toolCalls.userId, userId),
          ne(toolCalls.outcome, "success"),
          gte(toolCalls.createdAt, Date.now() - days * DAY),
        ),
      )
      .orderBy(desc(toolCalls.createdAt), desc(toolCalls.id))
      .limit(20)
      .all();
    return { tools: this.stats(days, userId), recentFailures };
  }
}
