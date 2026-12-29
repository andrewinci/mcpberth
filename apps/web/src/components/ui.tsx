import type { InstallStatus } from "@mcpberth/shared";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";

export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900/40 dark:focus-visible:ring-white/50";

const variants = {
  primary:
    "bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200",
  outline:
    "border border-neutral-300 bg-white hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:hover:bg-neutral-800",
  ghost: "hover:bg-neutral-100 dark:hover:bg-neutral-800",
  danger:
    "border border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950",
};

export function buttonClass(
  variant: keyof typeof variants = "primary",
  className?: string,
  size: "sm" | "md" = "md",
) {
  return cx(
    "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors select-none disabled:cursor-default disabled:opacity-50",
    size === "sm" ? "min-h-7 px-2.5 text-xs" : "min-h-9 px-3.5 py-1.5 text-sm",
    focusRing,
    variants[variant],
    className,
  );
}

export function Button({
  variant,
  size,
  className,
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof variants; size?: "sm" | "md" }) {
  return <button type="button" className={buttonClass(variant, className, size)} {...props} />;
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cx(
        // text-base on small screens stops iOS from zooming in on focus.
        "min-h-10 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-base placeholder:text-neutral-400 sm:min-h-9 sm:py-1.5 sm:text-sm dark:border-neutral-700 dark:bg-neutral-900",
        focusRing,
        className,
      )}
      {...props}
    />
  );
}

export function Checkbox({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      type="checkbox"
      className={cx(
        "size-4 shrink-0 cursor-pointer rounded accent-neutral-900 dark:accent-white",
        focusRing,
        className,
      )}
      {...props}
    />
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-default disabled:opacity-50",
        focusRing,
        checked ? "bg-green-600" : "bg-neutral-300 dark:bg-neutral-700",
      )}
    >
      <span
        className={cx(
          "inline-block size-5 rounded-full bg-white shadow transition-transform",
          checked ? "translate-x-5.5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

/** A row of mutually exclusive choices, wrapping when it does not fit. */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex max-w-full flex-wrap gap-1 rounded-lg bg-neutral-100 p-1 dark:bg-neutral-800"
    >
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={key === value}
          onClick={() => onChange(key)}
          className={cx(
            "min-h-8 shrink-0 cursor-pointer rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors",
            focusRing,
            key === value
              ? "bg-white text-neutral-900 shadow-sm dark:bg-neutral-950 dark:text-white"
              : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function Card({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cx(
        "rounded-xl border border-neutral-200 bg-white p-4 sm:p-5 dark:border-neutral-800 dark:bg-neutral-900",
        className,
      )}
    >
      {(title || actions) && (
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h2 className="font-medium">{title}</h2>}
            {description && <p className="mt-0.5 text-sm text-neutral-500">{description}</p>}
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <h1 className="text-2xl font-semibold tracking-tight">{children}</h1>;
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <Title>{title}</Title>
        {description && <p className="mt-1 text-sm text-neutral-500">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

const callouts = {
  info: "border-neutral-200 bg-neutral-50 text-neutral-800 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200",
  success:
    "border-green-200 bg-green-50 text-green-900 dark:border-green-900 dark:bg-green-950 dark:text-green-200",
  warning:
    "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
  danger:
    "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
};

export function Callout({
  variant = "info",
  children,
}: {
  variant?: keyof typeof callouts;
  children: ReactNode;
}) {
  return (
    <div className={cx("space-y-2 rounded-lg border p-3 text-sm", callouts[variant])}>
      {children}
    </div>
  );
}

export function ErrorText({ error }: { error: Error | null }) {
  return (
    error && (
      <p role="alert" className="text-sm break-words whitespace-pre-wrap text-red-600">
        {error.message}
      </p>
    )
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <p role="status" className="py-8 text-center text-sm text-neutral-500">
      {label}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-sm text-neutral-500">{children}</p>;
}

const badges: Record<InstallStatus, [string, string]> = {
  connected: [
    "Connected",
    "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300 before:bg-green-500",
  ],
  ready: [
    "Ready",
    "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300 before:bg-green-500",
  ],
  disconnected: [
    "Not connected",
    "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 before:bg-amber-500",
  ],
  needs_config: [
    "Needs setup",
    "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 before:bg-amber-500",
  ],
  error: ["Error", "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 before:bg-red-500"],
  unavailable: [
    "Unavailable",
    "bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 before:bg-neutral-500",
  ],
  disabled: [
    "Disabled",
    "bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 before:bg-neutral-500",
  ],
};

export function StatusBadge({ status }: { status: InstallStatus }) {
  const [label, colour] = badges[status];
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap before:size-1.5 before:rounded-full",
        colour,
      )}
    >
      {label}
    </span>
  );
}

export function CopyBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  // The clipboard API only exists on https and localhost.
  const canCopy = Boolean(navigator.clipboard);
  return (
    <div className="relative">
      <pre
        className={cx(
          "overflow-x-auto rounded-md bg-neutral-100 p-3 font-mono text-xs leading-relaxed dark:bg-neutral-800",
          canCopy && "pr-20",
        )}
      >
        {text}
      </pre>
      {canCopy && (
        <Button
          variant="outline"
          size="sm"
          className="absolute top-1.5 right-1.5"
          aria-live="polite"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      )}
    </div>
  );
}
