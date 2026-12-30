import type { Me, Usage } from "@mcpberth/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { BarList, TimeChart } from "../components/Charts";
import { ToolStatsTable } from "../components/ToolStats";
import {
  Card,
  CopyBlock,
  Empty,
  ErrorText,
  Loading,
  PageHeader,
  Segmented,
} from "../components/ui";

const periods = [
  [1, "24 hours"],
  [7, "7 days"],
  [30, "30 days"],
  [90, "90 days"],
] as const;

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-3 sm:p-4 dark:border-neutral-800 dark:bg-neutral-900">
      <p className="truncate text-xs text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{value}</p>
    </div>
  );
}

const time = (at: number) => new Date(at).toLocaleString();

export function Dashboard({ me }: { me: Me }) {
  const [days, setDays] = useState<number>(7);
  const usage = useQuery({
    queryKey: ["usage", days],
    queryFn: () => api<Usage>(`/api/usage?days=${days}`),
    refetchInterval: 15_000,
  });

  const data = usage.data;
  const stats = data?.tools ?? [];
  const calls = stats.reduce((sum, tool) => sum + tool.calls, 0);
  const failures = stats.reduce((sum, tool) => sum + tool.failures, 0);
  const totalMs = stats.reduce((sum, tool) => sum + tool.avgMs * tool.calls, 0);
  return (
    <>
      <PageHeader title="Dashboard" />
      <ErrorText error={usage.error} />
      <Card
        title="Your MCP endpoint"
        description={
          <>
            Client configs are on the{" "}
            <Link to="/tokens" className="underline">
              Tokens
            </Link>{" "}
            page. Older clients can use <code>{me.baseUrl}/sse</code>.
          </>
        }
      >
        <CopyBlock text={`${me.baseUrl}/mcp`} />
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <h2 className="font-medium">Usage</h2>
        <Segmented label="Period" value={days} options={periods} onChange={setDays} />
      </div>
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <Stat label="Tool calls" value={data ? calls : "–"} />
        <Stat
          label="Failure rate"
          value={calls ? `${Math.round((failures / calls) * 100)}%` : "–"}
        />
        <Stat label="Average time" value={calls ? `${Math.round(totalMs / calls)} ms` : "–"} />
      </div>
      {usage.isPending && <Loading />}
      {data && (
        <>
          <Card title="Calls over time">
            <TimeChart points={data.series} hourly={days === 1} />
          </Card>
          <div className="grid gap-4 sm:grid-cols-2">
            <Card title="By connector">
              {data.connectors.length === 0 && <Empty>No calls yet.</Empty>}
              <BarList
                bars={data.connectors.map((c, i) => ({
                  key: String(i),
                  label: c.name,
                  value: c.calls,
                  failures: c.failures,
                  hint: `${c.avgMs} ms on average · last ${time(c.lastAt)}`,
                }))}
              />
            </Card>
            <Card title="By client" description="As each client describes itself">
              {data.clients.length === 0 && <Empty>No calls yet.</Empty>}
              <BarList
                bars={data.clients.map((c, i) => ({
                  key: String(i),
                  label: [c.name ?? "Unknown client", c.version].filter(Boolean).join(" "),
                  value: c.calls,
                  failures: c.failures,
                  hint: `last ${time(c.lastAt)}`,
                }))}
              />
            </Card>
          </div>
          <Card title="Where calls come from" description="Give each device its own token">
            {data.sources.length === 0 && <Empty>No calls yet.</Empty>}
            <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
              {data.sources.map((s, i) => (
                <li key={i} className="py-2.5 first:pt-0 last:pb-0" title={s.userAgent ?? ""}>
                  <div className="flex justify-between gap-3">
                    <span className="min-w-0 truncate font-medium">
                      {s.tokenName ?? "Unknown token"}
                      {s.device && ` · ${s.device}`}
                    </span>
                    <span className="shrink-0 tabular-nums">{s.calls} calls</span>
                  </div>
                  <p className="break-words text-xs text-neutral-500">
                    {[s.clientName, s.ip, s.country].filter(Boolean).join(" · ")} · first{" "}
                    {time(s.firstAt)}, last {time(s.lastAt)}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Per tool">
            <ToolStatsTable stats={stats} />
          </Card>
        </>
      )}
      {data && data.recentFailures.length > 0 && (
        <Card title="Recent failures">
          <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
            {data.recentFailures.map((call, index) => (
              <li key={index} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <code>{call.name}</code>
                  <span className="text-xs text-neutral-500">
                    {time(call.createdAt)} · {call.outcome.replace("_", " ")} · {call.durationMs} ms
                  </span>
                </div>
                <p className="break-words whitespace-pre-wrap text-red-600">{call.error}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="text-sm">
        <Link to="/activity" className="underline">
          See the full activity log
        </Link>
      </p>
    </>
  );
}
