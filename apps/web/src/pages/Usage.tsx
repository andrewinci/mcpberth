import type { Usage as UsageData } from "@mcpberth/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { ToolStatsTable } from "../components/ToolStats";
import { Button, Card, ErrorText, Title } from "../components/ui";

const periods = [
  [1, "24 hours"],
  [7, "7 days"],
  [30, "30 days"],
] as const;

export function Usage() {
  const [days, setDays] = useState<number>(7);
  const usage = useQuery({
    queryKey: ["usage", days],
    queryFn: () => api<UsageData>(`/api/usage?days=${days}`),
    refetchInterval: 15_000,
  });

  return (
    <>
      <Title>Usage</Title>
      <div className="flex gap-2">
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
      <ErrorText error={usage.error} />
      {usage.data && (
        <>
          <Card>
            <ToolStatsTable stats={usage.data.tools} />
          </Card>
          <Card>
            <h2 className="mb-2 font-medium">Recent failures</h2>
            {usage.data.recentFailures.length === 0 && <p className="text-sm">None.</p>}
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
        </>
      )}
    </>
  );
}
