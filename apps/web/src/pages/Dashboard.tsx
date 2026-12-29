import type { Install, Me, Token, Usage } from "@mcpberth/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ToolStatsTable } from "../components/ToolStats";
import { Button, Card, CopyBlock, ErrorText, StatusBadge, Title } from "../components/ui";

const periods = [
  [1, "24 hours"],
  [7, "7 days"],
  [30, "30 days"],
] as const;

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <Card>
      <p className="text-xs text-neutral-500">{label}</p>
      <p className="text-2xl font-semibold">{value}</p>
    </Card>
  );
}

export function Dashboard({ me }: { me: Me }) {
  const [days, setDays] = useState<number>(7);
  const installs = useQuery({
    queryKey: ["installs"],
    queryFn: () => api<Install[]>("/api/installs"),
  });
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: () => api<Token[]>("/api/tokens") });
  const usage = useQuery({
    queryKey: ["usage", days],
    queryFn: () => api<Usage>(`/api/usage?days=${days}`),
    refetchInterval: 15_000,
  });

  const stats = usage.data?.tools ?? [];
  const calls = stats.reduce((sum, tool) => sum + tool.calls, 0);
  const failures = stats.reduce((sum, tool) => sum + tool.failures, 0);
  const totalMs = stats.reduce((sum, tool) => sum + tool.avgMs * tool.calls, 0);
  const attention = installs.data?.filter((i) =>
    ["needs_config", "disconnected", "error", "unavailable"].includes(i.status),
  ).length;
  const needsConnector = installs.data?.length === 0;
  const needsToken = tokens.data?.length === 0;

  return (
    <>
      <Title>Dashboard</Title>
      <ErrorText error={installs.error ?? tokens.error ?? usage.error} />

      {(needsConnector || needsToken) && (
        <Card>
          <h2 className="mb-2 font-medium">Get started</h2>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li className={needsConnector ? "" : "line-through"}>
              Install a connector from the{" "}
              <Link to="/catalog" className="underline">
                catalog
              </Link>
              .
            </li>
            <li className={needsToken ? "" : "line-through"}>
              <Link to="/tokens" className="underline">
                Create a token and connect your client
              </Link>
              .
            </li>
          </ol>
        </Card>
      )}

      <Card>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="font-medium">Connectors</h2>
          <Link to="/catalog" className="text-sm underline">
            Add
          </Link>
        </div>
        {needsConnector && <p className="text-sm">Nothing installed yet.</p>}
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {installs.data?.map((install) => (
            <li key={install.id} className="flex items-center justify-between gap-2 py-2">
              <Link to={`/installs/${install.id}`} className="hover:underline">
                {install.displayName}
                <span className="ml-2 font-mono text-xs text-neutral-500">{install.slug}__*</span>
              </Link>
              <StatusBadge status={install.status} />
            </li>
          ))}
        </ul>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-medium">Activity</h2>
        {periods.map(([value, label]) => (
          <Button
            key={value}
            variant={value === days ? "primary" : "outline"}
            onClick={() => setDays(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Tool calls" value={usage.data ? calls : "–"} />
        <Stat
          label="Failure rate"
          value={calls ? `${Math.round((failures / calls) * 100)}%` : "–"}
        />
        <Stat label="Average time" value={calls ? `${Math.round(totalMs / calls)} ms` : "–"} />
        <Stat label="Need attention" value={attention ?? "–"} />
      </div>
      {usage.data && (
        <Card>
          <ToolStatsTable stats={stats} />
        </Card>
      )}
      {usage.data && usage.data.recentFailures.length > 0 && (
        <Card>
          <h2 className="mb-2 font-medium">Recent failures</h2>
          <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
            {usage.data.recentFailures.map((call, index) => (
              <li key={index} className="py-2">
                <code>{call.name}</code>
                <span className="ml-2 text-xs text-neutral-500">
                  {new Date(call.createdAt).toLocaleString()} · {call.outcome.replace("_", " ")} ·{" "}
                  {call.durationMs} ms
                </span>
                <p className="whitespace-pre-wrap text-red-600">{call.error}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <h2 className="mb-2 font-medium">Your MCP endpoint</h2>
        <CopyBlock text={`${me.baseUrl}/mcp`} />
        <p className="mt-2 text-sm text-neutral-500">
          Client configs are on the{" "}
          <Link to="/tokens" className="underline">
            Tokens
          </Link>{" "}
          page. Older clients can use {me.baseUrl}/sse.
        </p>
      </Card>
    </>
  );
}
