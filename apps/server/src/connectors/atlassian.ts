import { z } from "zod";
import { ConnectorError, type InstallContext } from "./types.js";

/** Every request carries the API token, so only Atlassian Cloud sites are accepted. */
const siteUrl = z.url({ protocol: /^https$/, error: "Must be an https URL" }).refine((value) => {
  const url = URL.parse(value);
  return (
    !url ||
    (/^[a-z0-9-]+\.atlassian\.net$/.test(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port &&
      !/[?#]/.test(value))
  );
}, "Must be your Atlassian Cloud site, like https://yourteam.atlassian.net");

export const atlassianConfig = z.object({
  site_url: siteUrl.meta({
    title: "Site URL",
    description: "For example https://yourteam.atlassian.net",
  }),
  email: z
    .string()
    .trim()
    .min(1)
    .meta({ title: "Email", description: "The address of your Atlassian account" }),
  api_token: z.string().trim().min(1).meta({
    title: "API token",
    description: "An API token without scopes, from id.atlassian.com under Security",
    secret: true,
  }),
});

export const ATLASSIAN_HIGHLIGHT = "Atlassian Cloud only. The API token can do all that you can";

export function site(ctx: InstallContext): string {
  const url = siteUrl.safeParse(ctx.config.site_url);
  if (!url.success) throw new ConnectorError("Set a valid Atlassian site URL in mcpberth.");
  ctx.checkOutbound?.(url.data);
  return new URL(url.data).origin;
}

interface ErrorBody {
  message?: string;
  errorMessages?: string[];
  errors?: Record<string, string> | { title?: string }[];
}

function errorText(body: ErrorBody): string {
  const errors = Array.isArray(body.errors)
    ? body.errors.map((error) => error.title)
    : Object.entries(body.errors ?? {}).map(([field, message]) => `${field}: ${message}`);
  return [body.message, ...(body.errorMessages ?? []), ...errors]
    .filter(Boolean)
    .join("; ")
    .slice(0, 500);
}

export async function atlassian<T>(
  ctx: InstallContext,
  path: string,
  options: { method?: string; query?: Record<string, string | undefined>; body?: unknown } = {},
): Promise<T> {
  const url = new URL(site(ctx) + path);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  const token = ctx.getSecret("api_token");
  const email = String(ctx.config.email ?? "");
  if (!token || !email) {
    throw new ConnectorError("Enter your Atlassian email and API token in mcpberth.");
  }
  let response: Response;
  try {
    response = await ctx.fetch(url, {
      method: options.method ?? "GET",
      headers: {
        authorization: `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`,
        accept: "application/json",
        ...(options.body !== undefined && { "content-type": "application/json" }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      redirect: "error",
      signal: ctx.signal,
    });
  } catch {
    throw new ConnectorError(`Cannot reach ${url.host}`);
  }
  if (response.status === 401) {
    throw new ConnectorError("Atlassian rejected the sign-in. Check the email and API token.");
  }
  if (response.status === 409) {
    throw new ConnectorError("It changed on the server in the meantime. Read it again.");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ErrorBody;
    throw new ConnectorError(
      `Atlassian error ${response.status}: ${errorText(body) || response.statusText}`,
    );
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
