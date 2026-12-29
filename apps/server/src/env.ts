import { z } from "zod";

const list = z
  .string()
  .default("")
  .transform((value) =>
    value
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );

const httpUrl = z.url({ protocol: /^https?$/ });

const schema = z.object({
  BASE_URL: httpUrl.transform((value) => value.replace(/\/+$/, "")),
  MCPHUB_ENCRYPTION_KEY: z
    .string()
    .refine((value) => Buffer.from(value, "base64").length === 32, "must be 32 bytes, base64"),
  SESSION_SECRET: z.string().min(32),
  OIDC_ISSUER: httpUrl,
  OIDC_CLIENT_ID: z.string().min(1),
  OIDC_CLIENT_SECRET: z.string().min(1),
  ADMIN_EMAILS: list,
  ALLOWED_EMAILS: list,
  ALLOWED_EMAIL_DOMAINS: list,
  DATA_DIR: z.string().default("/data"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(120),
  TOOL_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
  const result = schema.safeParse(present);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) =>
        `  ${issue.path.join(".")}: ${present[String(issue.path[0])] === undefined ? "is required" : issue.message}`,
    );
    throw new Error(`Invalid configuration:\n${problems.join("\n")}`);
  }
  return result.data;
}

/** With no allowlist configured, anyone the OIDC provider accepts may log in. */
export function isEmailAllowed(env: Env, email: string): boolean {
  const normalized = email.toLowerCase();
  if (env.ALLOWED_EMAILS.length === 0 && env.ALLOWED_EMAIL_DOMAINS.length === 0) return true;
  return (
    env.ALLOWED_EMAILS.includes(normalized) ||
    env.ALLOWED_EMAIL_DOMAINS.includes(normalized.slice(normalized.lastIndexOf("@") + 1)) ||
    env.ADMIN_EMAILS.includes(normalized)
  );
}
