import { AsyncLocalStorage } from "node:async_hooks";
import type { FastifyRequest } from "fastify";

/** Where a request came from. */
export interface Caller {
  ip?: string;
  userAgent?: string;
  country?: string;
  tokenId?: string;
  tokenName?: string;
}

/** Carries the caller of the current HTTP request into the MCP handlers it triggers. */
export const callers = new AsyncLocalStorage<Caller>();

export function callerOf(request: FastifyRequest, trustProxy: boolean | string): Caller {
  // Only a trusted proxy's word is taken for the country, since anyone can send the header.
  const country = trustProxy ? request.headers["cf-ipcountry"] : undefined;
  return {
    ip: request.ip,
    userAgent: request.headers["user-agent"]?.slice(0, 300),
    country: typeof country === "string" ? country.slice(0, 2).toUpperCase() : undefined,
  };
}

/** A guess at the kind of device from the user agent. Many MCP clients do not say. */
export function deviceOf(userAgent: string | null | undefined): string | null {
  const known: [RegExp, string][] = [
    [/iphone/i, "iPhone"],
    [/ipad/i, "iPad"],
    [/android/i, "Android"],
    [/mac ?os|macintosh|darwin/i, "Mac"],
    [/windows|win32|win64/i, "Windows"],
    [/linux/i, "Linux"],
  ];
  return known.find(([pattern]) => pattern.test(userAgent ?? ""))?.[1] ?? null;
}
