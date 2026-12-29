import type { Me, Usage } from "@mcpberth/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ToolStatsTable } from "../components/ToolStats";
import { Card, CopyBlock, ErrorText, Loading, PageHeader, Segmented } from "../components/ui";

const periods = [
  [1, "24 hours"],
  [7, "7 days"],
  [30, "30 days"],
] as const;

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-3 sm:p-4 dark:border-neutral-800 dark:bg-neutral-900">
      <p className="truncate text-xs text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{value}</p>
    </div>
  );
}

export function Dashboard({ me }: { me: Me }) {
  const [days, setDays] = useState<number>(7);
  const usage = useQuery({
    queryKey: ["usage", days],
    queryFn: () => api<Usage>(`/api/usage?days=${days}`),
    refetchInterval: 15_000,
  });

  const stats = usage.data?.tools ?? [];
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
        <h2 className="font-medium">Activity</h2>
        <Segmented label="Period" value={days} options={periods} onChange={setDays} />
      </div>
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <Stat label="Tool calls" value={usage.data ? calls : "–"} />
        <Stat
          label="Failure rate"
          value={calls ? `${Math.round((failures / calls) * 100)}%` : "–"}
        />
        <Stat label="Average time" value={calls ? `${Math.round(totalMs / calls)} ms` : "–"} />
      </div>
      {usage.isPending && <Loading />}
      {usage.data && (
        <Card title="Per tool">
          <ToolStatsTable stats={stats} />
        </Card>
      )}
      {usage.data && usage.data.recentFailures.length > 0 && (
        <Card title="Recent failures">
          <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
            {usage.data.recentFailures.map((call, index) => (
              <li key={index} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <code>{call.name}</code>
                  <span className="text-xs text-neutral-500">
                    {new Date(call.createdAt).toLocaleString()} · {call.outcome.replace("_", " ")} ·{" "}
                    {call.durationMs} ms
                  </span>
                </div>
                <p className="break-words whitespace-pre-wrap text-red-600">{call.error}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
