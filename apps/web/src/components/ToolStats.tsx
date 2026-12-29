import type { ToolStats } from "@mcpberth/shared";
import { Empty } from "./ui";

export function ToolStatsTable({ stats }: { stats: ToolStats[] }) {
  if (stats.length === 0) return <Empty>No tool calls in this period.</Empty>;
  return (
    <div className="-mx-4 overflow-x-auto sm:mx-0">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-neutral-500">
          <tr className="border-b border-neutral-200 dark:border-neutral-800">
            <th className="px-4 py-2 font-medium sm:pl-0">Tool</th>
            <th className="px-2 py-2 text-right font-medium">Calls</th>
            <th className="px-2 py-2 text-right font-medium">Failures</th>
            <th className="px-2 py-2 text-right font-medium">Average</th>
            <th className="hidden px-2 py-2 text-right font-medium sm:table-cell sm:pr-0">
              Slowest
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100 tabular-nums dark:divide-neutral-800/60">
          {stats.map((row) => (
            <tr key={`${row.connectorId}/${row.tool}`}>
              <td className="px-4 py-2 sm:pl-0">
                <span className="block text-xs text-neutral-500">{row.connectorId}</span>
                <code className="bg-transparent p-0 text-sm">{row.tool}</code>
              </td>
              <td className="px-2 py-2 text-right">{row.calls}</td>
              <td
                className={`px-2 py-2 text-right ${row.failures ? "font-medium text-red-600" : "text-neutral-400"}`}
              >
                {row.failures}
              </td>
              <td className="px-2 py-2 text-right whitespace-nowrap">{row.avgMs} ms</td>
              <td className="hidden px-2 py-2 text-right whitespace-nowrap sm:table-cell sm:pr-0">
                {row.maxMs} ms
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
