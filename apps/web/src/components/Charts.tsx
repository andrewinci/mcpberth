import type { UsagePoint } from "@mcpberth/shared";

/** Calls over time, with the failed part of each bar in red. Plain SVG, so no library is needed. */
export function TimeChart({ points, hourly }: { points: UsagePoint[]; hourly: boolean }) {
  const max = Math.max(1, ...points.map((point) => point.calls));
  const width = 100 / points.length;
  const label = (at: number) =>
    hourly
      ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : new Date(at).toLocaleDateString([], { day: "numeric", month: "short" });

  return (
    <figure>
      <figcaption className="mb-1 text-xs text-neutral-500">
        Peak {max} {max === 1 ? "call" : "calls"} per {hourly ? "hour" : "day"}
      </figcaption>
      <svg
        viewBox="0 0 100 40"
        preserveAspectRatio="none"
        className="h-40 w-full"
        role="img"
        aria-label="Tool calls over time"
      >
        {points.map((point, i) => {
          const height = (point.calls / max) * 40;
          const failed = (point.failures / max) * 40;
          return (
            <g key={point.at}>
              <title>{`${label(point.at)}: ${point.calls} calls, ${point.failures} failed`}</title>
              <rect x={i * width} y={0} width={width} height={40} fill="transparent" />
              <rect
                x={i * width + width * 0.1}
                y={40 - height}
                width={width * 0.8}
                height={height - failed}
                className="fill-neutral-700 dark:fill-neutral-300"
              />
              <rect
                x={i * width + width * 0.1}
                y={40 - failed}
                width={width * 0.8}
                height={failed}
                className="fill-red-500"
              />
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-xs text-neutral-500">
        <span>{label(points[0]?.at ?? 0)}</span>
        <span>{label(points.at(-1)?.at ?? 0)}</span>
      </div>
    </figure>
  );
}

export interface Bar {
  key: string;
  label: string;
  hint?: string;
  value: number;
  failures?: number;
}

/** Horizontal bars comparing a count across things. */
export function BarList({ bars }: { bars: Bar[] }) {
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  return (
    <ul className="space-y-3 text-sm">
      {bars.map((bar) => (
        <li key={bar.key}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate font-medium">{bar.label}</span>
            <span className="shrink-0 tabular-nums">{bar.value}</span>
          </div>
          <svg
            viewBox="0 0 100 4"
            preserveAspectRatio="none"
            className="h-1.5 w-full rounded-full bg-neutral-100 dark:bg-neutral-800"
            aria-hidden
          >
            <rect
              width={(bar.value / max) * 100}
              height={4}
              className="fill-neutral-700 dark:fill-neutral-300"
            />
            <rect width={((bar.failures ?? 0) / max) * 100} height={4} className="fill-red-500" />
          </svg>
          {bar.hint && <p className="mt-0.5 text-xs text-neutral-500">{bar.hint}</p>}
        </li>
      ))}
    </ul>
  );
}
