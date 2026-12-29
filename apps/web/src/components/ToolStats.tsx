import type { ToolStats } from "@mcpberth/shared";

export function ToolStatsTable({ stats }: { stats: ToolStats[] }) {
  if (stats.length === 0) return <p className="text-sm">No tool calls in this period.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr>
            <th>Tool</th>
            <th>Calls</th>
            <th>Failures</th>
            <th>Average</th>
            <th>Slowest</th>
          </tr>
        </thead>
        <tbody>
          {stats.map((row) => (
            <tr key={`${row.connectorId}/${row.tool}`}>
              <td>
                <code>
                  {row.connectorId} / {row.tool}
                </code>
              </td>
              <td>{row.calls}</td>
              <td className={row.failures ? "text-red-600" : ""}>{row.failures}</td>
              <td>{row.avgMs} ms</td>
              <td>{row.maxMs} ms</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
