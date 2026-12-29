import type { AdminHealth, AdminUser, ToolStats } from "@mcpberth/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { ToolStatsTable } from "../components/ToolStats";
import { Card, ErrorText, Title } from "../components/ui";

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
      <Title>Admin</Title>
      <ErrorText error={users.error ?? health.error ?? usage.error} />
      {health.data && (
        <Card>
          <p className="text-sm">
            Version {health.data.version} · database {health.data.database ? "ok" : "down"} · up{" "}
            {Math.floor(health.data.uptimeSeconds / 60)} min · {health.data.users} users ·{" "}
            {health.data.installs} installs · {health.data.mcpSessions} live MCP sessions
          </p>
        </Card>
      )}
      {usage.data && (
        <Card>
          <h2 className="mb-2 font-medium">Tool calls, all users, last 7 days</h2>
          <ToolStatsTable stats={usage.data} />
        </Card>
      )}
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th>Email</th>
                <th>Name</th>
                <th>Role</th>
                <th>Installs</th>
                <th>Last login</th>
              </tr>
            </thead>
            <tbody>
              {users.data?.map((user) => (
                <tr key={user.id}>
                  <td>{user.email}</td>
                  <td>{user.name}</td>
                  <td>{user.isAdmin ? "Admin" : "User"}</td>
                  <td>{user.installCount}</td>
                  <td>{new Date(user.lastLoginAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
