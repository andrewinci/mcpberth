import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { ConnectorError, type InstallContext } from "./types.js";

export const REJECTED =
  "Apple rejected the sign-in. Check the address and use an app-specific password.";

export const appPassword = z
  .string()
  .trim()
  // Also stops people from pasting their real Apple password by mistake.
  .regex(
    /^[a-z]{4}-[a-z]{4}-[a-z]{4}-[a-z]{4}$/i,
    "An app-specific password looks like abcd-efgh-ijkl-mnop",
  )
  .meta({
    title: "App-specific password",
    description: "Create one at account.apple.com under Sign-In and Security",
    secret: true,
  });

export const HIGHLIGHT =
  "Needs an app-specific password, which Apple does not limit to one service";

export function credentials(ctx: InstallContext) {
  const user = String(ctx.config.apple_id ?? "");
  const password = ctx.getSecret("app_password");
  if (!user || !password) {
    throw new ConnectorError("Enter your Apple address and app-specific password in mcpberth.");
  }
  return { user, password };
}

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  htmlEntities: true,
  isArray: (name) => ["response", "propstat", "comp"].includes(name),
});

/**
 * Addresses come from server responses and tool arguments, and each request carries the password,
 * so only Apple's hosts are accepted.
 */
export function appleUrl(href: string, base?: string): string {
  const url = URL.parse(href, base);
  if (!url || url.protocol !== "https:" || !/(^|\.)icloud\.com$/.test(url.hostname)) {
    throw new ConnectorError("Not an iCloud address");
  }
  return url.href;
}

export async function dav(
  ctx: InstallContext,
  url: string,
  method: string,
  options: { headers?: Record<string, string>; body?: string } = {},
): Promise<{ response: Response; url: string }> {
  const { user, password } = credentials(ctx);
  let target = appleUrl(url);
  for (let hop = 0; hop < 4; hop++) {
    const response = await ctx.fetch(target, {
      method,
      headers: {
        authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
        ...options.headers,
      },
      body: options.body,
      redirect: "manual",
      signal: ctx.signal,
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      target = appleUrl(location, target);
      continue;
    }
    if (response.status === 401) throw new ConnectorError(REJECTED);
    if (response.status === 412) {
      throw new ConnectorError("It changed on the server in the meantime. Read it again.");
    }
    if (!response.ok) throw new ConnectorError(`iCloud error ${response.status}`);
    return { response, url: target };
  }
  throw new ConnectorError("iCloud redirected too many times");
}

export interface DavResource {
  url: string;
  prop: Record<string, unknown>;
}

export async function multistatus(
  ctx: InstallContext,
  url: string,
  method: "PROPFIND" | "REPORT",
  depth: "0" | "1",
  body: string,
): Promise<DavResource[]> {
  const result = await dav(ctx, url, method, {
    headers: { depth, "content-type": "application/xml; charset=utf-8" },
    body: `<?xml version="1.0" encoding="utf-8"?>${body}`,
  });
  const xml = parser.parse(await result.response.text()) as {
    multistatus?: {
      response?: {
        href: string;
        propstat?: { status?: string; prop?: Record<string, unknown> }[];
      }[];
    };
  };
  return (xml.multistatus?.response ?? []).map((entry) => ({
    url: appleUrl(entry.href, result.url),
    prop: Object.assign(
      {},
      ...(entry.propstat ?? []).filter((p) => p.status?.includes(" 200 ")).map((p) => p.prop),
    ) as Record<string, unknown>,
  }));
}

export const NS =
  'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="urn:ietf:params:xml:ns:carddav"';

/** Finds the user's collection of calendars or address books. */
export async function davHome(
  ctx: InstallContext,
  root: string,
  property: "c:calendar-home-set" | "a:addressbook-home-set",
): Promise<string> {
  const find = async (url: string, prop: string) => {
    const body = `<d:propfind ${NS}><d:prop><${prop}/></d:prop></d:propfind>`;
    const [resource] = await multistatus(ctx, url, "PROPFIND", "0", body);
    const value = resource?.prop[prop.slice(prop.indexOf(":") + 1)] as { href?: string };
    if (!value?.href) throw new ConnectorError("iCloud did not say where your data is");
    return appleUrl(value.href, resource!.url);
  };
  return find(await find(root, "d:current-user-principal"), property);
}

export const hasType = (resource: DavResource, type: string) =>
  typeof resource.prop.resourcetype === "object" &&
  resource.prop.resourcetype !== null &&
  type in resource.prop.resourcetype;
