import { OAuth2Server } from "oauth2-mock-server";
import { buildApp } from "../src/app.js";
import { openDatabase } from "../src/db/index.js";
import { loadEnv } from "../src/env.js";

export async function startOidc() {
  const oidc = new OAuth2Server();
  await oidc.issuer.keys.generate("RS256");
  await oidc.start(0, "127.0.0.1");
  const user = { sub: "alice", email: "alice@example.com", name: "Alice" };
  oidc.service.on("beforeTokenSigning", (token: { payload: Record<string, unknown> }) => {
    Object.assign(token.payload, user);
  });
  return { oidc, user };
}

export async function startApp(
  issuer: string,
  options: { env?: Record<string, string>; fetch?: typeof fetch } = {},
) {
  const env = loadEnv({
    BASE_URL: "http://localhost:8080",
    MCPBERTH_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
    SESSION_SECRET: "s".repeat(32),
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: "mcpberth",
    OIDC_CLIENT_SECRET: "secret",
    ADMIN_EMAILS: "alice@example.com",
    OUTBOUND_ALLOWED_HOSTS: "127.0.0.1:*,localhost:*,opencode.test:4096",
    LOG_LEVEL: "silent",
    ...options.env,
  });
  const db = openDatabase(":memory:");
  const app = await buildApp(env, db, { fetch: options.fetch });
  const url = await app.listen({ port: 0, host: "127.0.0.1" });
  return { app, db, url };
}

export type TestApp = Awaited<ReturnType<typeof startApp>>;

function cookieOf(response: Response) {
  return response.headers.getSetCookie()[0]?.split(";")[0] ?? "";
}

/** Runs the whole OIDC code flow and returns an API client holding the session cookie. */
export async function login({ url }: TestApp) {
  const start = await fetch(`${url}/auth/login`, { redirect: "manual" });
  const provider = await fetch(start.headers.get("location")!, { redirect: "manual" });
  const callback = new URL(provider.headers.get("location")!);
  const done = await fetch(`${url}${callback.pathname}${callback.search}`, {
    redirect: "manual",
    headers: { cookie: cookieOf(start) },
  });
  const cookie = cookieOf(done);

  return {
    status: done.status,
    cookie,
    async request(path: string, method = "GET", body?: unknown) {
      const response = await fetch(url + path, {
        method,
        redirect: "manual",
        headers: {
          cookie,
          "x-requested-with": "mcpberth",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      const json = response.headers.get("content-type")?.includes("json");
      return {
        status: response.status,
        location: response.headers.get("location"),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        body: (json ? JSON.parse(text) : text) as any,
      };
    },
  };
}
