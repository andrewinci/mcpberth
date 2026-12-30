import type { ActivityEntry } from "@mcpberth/shared";
import { Empty } from "./ui";

const titles: Record<ActivityEntry["type"], string> = {
  tool_call: "Tool call",
  mcp_connected: "Client connected",
  mcp_auth_failed: "Rejected MCP request",
  login: "Signed in",
  login_failed: "Failed sign-in",
  logout: "Signed out",
  token_created: "Token created",
  token_revoked: "Token revoked",
  install_added: "Connector installed",
  install_changed: "Connector changed",
  install_removed: "Connector removed",
  account_connected: "Account connected",
  account_disconnected: "Account disconnected",
  skill_saved: "Skill saved",
  skill_removed: "Skill removed",
};

const failed = (entry: ActivityEntry) =>
  entry.type === "mcp_auth_failed" ||
  entry.type === "login_failed" ||
  (entry.outcome !== null && entry.outcome !== "success");

export function ActivityList({
  entries,
  showUser,
}: {
  entries: ActivityEntry[];
  showUser?: boolean;
}) {
  if (entries.length === 0) return <Empty>Nothing in this period.</Empty>;
  return (
    <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
      {entries.map((entry) => {
        const client = [entry.clientName, entry.clientVersion].filter(Boolean).join(" ");
        const origin = [
          showUser && (entry.user ?? "unknown user"),
          entry.tokenName && `token “${entry.tokenName}”`,
          client,
          entry.device,
          entry.ip && `${entry.ip}${entry.country ? ` (${entry.country})` : ""}`,
        ].filter(Boolean);
        return (
          <li key={entry.id} className="space-y-0.5 py-2.5 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className={failed(entry) ? "font-medium text-red-600" : "font-medium"}>
                {entry.action ? <code>{entry.action}</code> : titles[entry.type]}
                {entry.outcome && entry.outcome !== "success" && (
                  <span className="ml-2 text-xs">{entry.outcome.replace("_", " ")}</span>
                )}
              </span>
              <time className="text-xs text-neutral-500">
                {new Date(entry.at).toLocaleString()}
                {entry.durationMs !== null && ` · ${entry.durationMs} ms`}
              </time>
            </div>
            <p className="break-words text-xs text-neutral-500" title={entry.userAgent ?? ""}>
              {origin.join(" · ")}
            </p>
            {entry.detail && (
              <p className="break-words whitespace-pre-wrap text-xs text-neutral-500">
                {entry.detail}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
