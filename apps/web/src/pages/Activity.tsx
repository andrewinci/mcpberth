import type { ActivityEntry, Me } from "@mcpberth/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { ActivityList } from "../components/ActivityList";
import { Card, ErrorText, Input, Loading, PageHeader, Segmented } from "../components/ui";

const periods = [
  [1, "24 hours"],
  [7, "7 days"],
  [30, "30 days"],
  [90, "90 days"],
] as const;
const kinds = [
  ["all", "Everything"],
  ["calls", "Tool calls"],
  ["security", "Sign-ins and changes"],
] as const;
const scopes = [
  ["mine", "Me"],
  ["everyone", "All users"],
] as const;

export function Activity({ me }: { me: Me }) {
  const [days, setDays] = useState<number>(7);
  const [kind, setKind] = useState<(typeof kinds)[number][0]>("all");
  const [scope, setScope] = useState<(typeof scopes)[number][0]>("mine");
  const [search, setSearch] = useState("");
  const path = scope === "everyone" ? "/api/admin/activity" : "/api/activity";
  const activity = useQuery({
    queryKey: ["activity", scope, days],
    queryFn: () => api<ActivityEntry[]>(`${path}?days=${days}&limit=500`),
    refetchInterval: 15_000,
  });

  const wanted = search.trim().toLowerCase();
  const entries = (activity.data ?? []).filter(
    (entry) =>
      (kind === "all" || (kind === "calls") === (entry.type === "tool_call")) &&
      (!wanted || Object.values(entry).join(" ").toLowerCase().includes(wanted)),
  );

  return (
    <>
      <PageHeader
        title="Activity"
        description="Who did what, when and from where. Call arguments and results are never stored."
      />
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Period" value={days} options={periods} onChange={setDays} />
        <Segmented label="Kind" value={kind} options={kinds} onChange={setKind} />
        {me.isAdmin && (
          <Segmented label="Whose" value={scope} options={scopes} onChange={setScope} />
        )}
      </div>
      <Input
        type="search"
        aria-label="Filter activity"
        placeholder="Filter by tool, token, client or address"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <ErrorText error={activity.error} />
      {activity.isPending && <Loading />}
      {activity.data && (
        <Card>
          <ActivityList entries={entries} showUser={scope === "everyone"} />
        </Card>
      )}
    </>
  );
}
