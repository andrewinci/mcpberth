import type { AdminHealth, AdminUser, ToolStats } from "@mcpberth/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { ToolStatsTable } from "../components/ToolStats";
import { Card, ErrorText, Loading, PageHeader } from "../components/ui";

function uptime(seconds: number) {
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h`;
  return `${Math.floor(seconds / 86_400)} d`;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <p className="text-xs text-neutral-500">{label}</p>
      <p className="truncate text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

export function Admin() {
  const users = useQuery({
    queryKey: ["admin", "users"],
    queryFn: () => api<AdminUser[]>("/api/admin/users"),
  });
  const health = useQuery({
    queryKey: ["admin", "health"],
    queryFn: () => api<AdminHealth>("/api/admin/health"),
  });

  const usage = useQuery({
    queryKey: ["admin", "usage"],
    queryFn: () => api<ToolStats[]>("/api/admin/usage?days=7"),
  });

  return (
    <>
      <PageHeader title="Admin" />
      <ErrorText error={users.error ?? health.error ?? usage.error} />
      {health.data && (
        <Card title="Server">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Version" value={health.data.version} />
            <Stat label="Database" value={health.data.database ? "ok" : "down"} />
            <Stat label="Uptime" value={uptime(health.data.uptimeSeconds)} />
            <Stat label="Users" value={health.data.users} />
            <Stat label="Installs" value={health.data.installs} />
            <Stat label="MCP sessions" value={health.data.mcpSessions} />
          </div>
        </Card>
      )}
      {usage.data && (
        <Card title="Tool calls" description="All users, last 7 days">
          <ToolStatsTable stats={usage.data} />
        </Card>
      )}
      <Card title="Users">
        {users.isPending && <Loading />}
        {users.data && (
          <div className="-mx-4 overflow-x-auto sm:mx-0">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-neutral-500">
                <tr className="border-b border-neutral-200 dark:border-neutral-800">
                  <th className="px-4 py-2 font-medium sm:pl-0">User</th>
                  <th className="px-2 py-2 font-medium">Role</th>
                  <th className="px-2 py-2 text-right font-medium">Installs</th>
                  <th className="hidden px-2 py-2 font-medium sm:table-cell sm:pr-0">Last login</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
                {users.data.map((user) => (
                  <tr key={user.id}>
                    <td className="max-w-[55vw] px-4 py-2 sm:max-w-none sm:pl-0">
                      <span className="block truncate">{user.email}</span>
                      {user.name && (
                        <span className="block truncate text-xs text-neutral-500">{user.name}</span>
                      )}
                      <span className="block text-xs text-neutral-500 sm:hidden">
                        {new Date(user.lastLoginAt).toLocaleDateString()}
                      </span>
                    </td>
                    <td className="px-2 py-2">{user.isAdmin ? "Admin" : "User"}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{user.installCount}</td>
                    <td className="hidden px-2 py-2 whitespace-nowrap sm:table-cell sm:pr-0">
                      {new Date(user.lastLoginAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
