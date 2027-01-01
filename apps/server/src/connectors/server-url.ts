import { z } from "zod";
import { ConnectorError, type InstallContext } from "./types.js";

/**
 * The user's server. A query or fragment would swallow the API path appended to it, letting the
 * address choose which page of a host gets requested.
 */
export const serverUrl = z
  .url({ protocol: /^https?$/, error: "Must be an http or https URL" })
  .refine((value) => {
    const url = URL.parse(value);
    return !url || (!url.username && !url.password && !/[?#]/.test(value));
  }, "Must not contain credentials, a query or a fragment");

/** The configured address without a trailing slash, checked again and against the allowlist. */
export function serverBase(ctx: InstallContext, value: unknown, service: string): string {
  const url = serverUrl.safeParse(value);
  if (!url.success) throw new ConnectorError(`Set a valid ${service} server URL in mcpberth.`);
  ctx.checkOutbound?.(url.data);
  return url.data.replace(/\/+$/, "");
}
