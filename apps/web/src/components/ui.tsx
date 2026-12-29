import type { InstallStatus } from "@mcpberth/shared";
import { type ComponentProps, type ReactNode, useState } from "react";

const variants = {
  primary:
    "bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200",
  outline:
    "border border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800",
  danger: "bg-red-600 text-white hover:bg-red-500",
};

export function buttonClass(variant: keyof typeof variants = "primary") {
  return `inline-flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium cursor-pointer disabled:opacity-50 disabled:cursor-default ${variants[variant]}`;
}

export function Button({
  variant,
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof variants }) {
  return <button type="button" className={buttonClass(variant)} {...props} />;
}

export function Input(props: ComponentProps<"input">) {
  return (
    <input
      className="w-full rounded-md border border-neutral-300 bg-transparent px-3 py-1.5 text-sm dark:border-neutral-700"
      {...props}
    />
  );
}

export function Card({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
      {children}
    </div>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <h1 className="text-2xl font-semibold">{children}</h1>;
}

export function ErrorText({ error }: { error: Error | null }) {
  return error && <p className="text-sm whitespace-pre-wrap text-red-600">{error.message}</p>;
}

const badges: Record<InstallStatus, [string, string]> = {
  connected: ["Connected", "bg-green-100 text-green-800"],
  ready: ["Ready", "bg-green-100 text-green-800"],
  disconnected: ["Not connected", "bg-amber-100 text-amber-800"],
  needs_config: ["Needs setup", "bg-amber-100 text-amber-800"],
  error: ["Error", "bg-red-100 text-red-800"],
  unavailable: ["Unavailable", "bg-neutral-200 text-neutral-700"],
  disabled: ["Disabled", "bg-neutral-200 text-neutral-700"],
};

export function StatusBadge({ status }: { status: InstallStatus }) {
  const [label, colour] = badges[status];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${colour}`}>{label}</span>;
}

export function CopyBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-2">
      <pre className="min-w-0 flex-1 overflow-x-auto rounded-md bg-neutral-100 p-3 text-xs dark:bg-neutral-800">
        {text}
      </pre>
      <Button
        variant="outline"
        onClick={async () => {
          // The clipboard API only exists on https and localhost.
          await navigator.clipboard?.writeText(text);
          setCopied(Boolean(navigator.clipboard));
        }}
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}
