import { z } from "zod";
import type { OAuthClient, TelegramApp } from "./connectors/types.js";
import { EgressPolicy } from "./net/egress.js";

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

const schema = z
  .object({
    BASE_URL: httpUrl.transform((value) => value.replace(/\/+$/, "")),
    MCPBERTH_ENCRYPTION_KEY: z
      .string()
      .refine((value) => Buffer.from(value, "base64").length === 32, "must be 32 bytes, base64"),
    SESSION_SECRET: z.string().min(32),
    OIDC_ISSUER: httpUrl.optional(),
    OIDC_CLIENT_ID: z.string().min(1).optional(),
    OIDC_CLIENT_SECRET: z.string().min(1).optional(),
    ADMIN_USERNAME: z.string().min(1).optional(),
    ADMIN_PASSWORD: z.string().min(8).optional(),
    ADMIN_EMAILS: list,
    ALLOWED_EMAILS: list,
    ALLOWED_EMAIL_DOMAINS: list,
    DATA_DIR: z.string().default("/data"),
    PORT: z.coerce.number().int().min(1).max(65535).default(8080),
    /**
     * Whether X-Forwarded-* headers from the reverse proxy are believed. `true`, or a
     * comma-separated list of proxy addresses or CIDR ranges.
     */
    TRUST_PROXY: z
      .string()
      .default("false")
      .transform((value): boolean | string => {
        const lower = value.trim().toLowerCase();
        if (["true", "1", "yes"].includes(lower)) return true;
        if (["false", "0", "no"].includes(lower)) return false;
        return value
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
          .join(",");
      }),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(120),
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    TELEGRAM_API_ID: z.coerce.number().int().positive().optional(),
    TELEGRAM_API_HASH: z.string().min(1).optional(),
    OUTBOUND_ALLOWED_HOSTS: list.pipe(
      z.array(z.string()).superRefine((entries, ctx) => {
        try {
          new EgressPolicy(entries);
        } catch (error) {
          ctx.addIssue({ code: "custom", message: (error as Error).message });
        }
      }),
    ),
    METRICS_TOKEN: z.string().min(16).optional(),
    TOOL_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  })
  .superRefine((env, ctx) => {
    /** Reports the unset members of a partly configured group, and whether any were set. */
    const group = (keys: (keyof typeof env)[]) => {
      const unset = keys.filter((key) => env[key] === undefined);
      if (unset.length === keys.length) return false;
      for (const key of unset) {
        ctx.addIssue({ code: "custom", path: [key], message: "is required" });
      }
      return true;
    };
    const oidc = group(["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"]);
    const password = group(["ADMIN_USERNAME", "ADMIN_PASSWORD"]);
    group(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
    if (!oidc && !password) {
      ctx.addIssue({
        code: "custom",
        path: ["ADMIN_USERNAME"],
        message: "set ADMIN_USERNAME and ADMIN_PASSWORD, or the OIDC_* variables, to allow login",
      });
    }
  });

export type Env = z.infer<typeof schema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
  const result = schema.safeParse(present);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) =>
        `  ${issue.path.join(".")}: ${issue.code !== "custom" && present[String(issue.path[0])] === undefined ? "is required" : issue.message}`,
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

/** The issuer recorded for the password account; it cannot clash with an OIDC issuer URL. */
export const LOCAL_ISSUER = "local";

export interface Identity {
  oidcIssuer: string;
  oidcSubject: string;
  email: string;
}

export function isUserAllowed(env: Env, user: Identity): boolean {
  if (user.oidcIssuer === LOCAL_ISSUER) return user.oidcSubject === env.ADMIN_USERNAME;
  return isEmailAllowed(env, user.email);
}

export function isAdmin(env: Env, user: Identity): boolean {
  if (user.oidcIssuer === LOCAL_ISSUER) return user.oidcSubject === env.ADMIN_USERNAME;
  return env.ADMIN_EMAILS.includes(user.email.toLowerCase());
}

/** OAuth clients the operator provides for all users, by connector OAuth provider. */
export function telegramApp(env: Env): TelegramApp | undefined {
  const { TELEGRAM_API_ID: apiId, TELEGRAM_API_HASH: apiHash } = env;
  return apiId && apiHash ? { apiId, apiHash } : undefined;
}

export function oauthClients(env: Env): Record<string, OAuthClient> {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = env;
  return clientId && clientSecret ? { google: { clientId, clientSecret } } : {};
}
