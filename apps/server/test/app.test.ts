import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installSecrets, tokens } from "../src/db/schema.js";
import { login, startApp, startOidc, type TestApp } from "./helpers.js";

let provider: Awaited<ReturnType<typeof startOidc>>;
let server: TestApp;
let google: { refreshError?: string; calls: { url: string; body?: string }[] };

const googleEnv = { GOOGLE_CLIENT_ID: "shared-id", GOOGLE_CLIENT_SECRET: "shared-secret" };

const fakeGoogle: typeof fetch = async (input, init) => {
  const url = String(input);
  google.calls.push({ url, body: init?.body?.toString() });
  if (url === "https://oauth2.googleapis.com/token") {
    if (google.refreshError) return Response.json({ error: google.refreshError }, { status: 400 });
    return Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 0 });
  }
  if (url.includes("/settings/timezone")) return Response.json({ value: "Europe/London" });
  return Response.json({
    items: [
      { id: "me@example.com", summary: "Me", primary: true },
      { id: "team", summary: "Team", accessRole: "reader" },
    ],
  });
};

beforeAll(async () => {
  provider = await startOidc();
  google = { calls: [] };
  server = await startApp(provider.oidc.issuer.url!, { fetch: fakeGoogle, env: googleEnv });
});

afterAll(async () => {
  await server.app.close();
  await provider.oidc.stop();
});

async function loginAs(name: string) {
  Object.assign(provider.user, { sub: name, email: `${name}@example.com`, name });
  return login(server);
}

async function connect(token: string, kind: "http" | "sse" = "http") {
  const headers = { authorization: `Bearer ${token}` };
  const transport =
    kind === "http"
      ? new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
          requestInit: { headers },
        })
      : new SSEClientTransport(new URL(`${server.url}/sse`), {
          requestInit: { headers },
          eventSourceInit: {
            fetch: (url, init) => fetch(url, { ...init, headers: { ...init.headers, ...headers } }),
          },
        });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(transport);
  return client;
}

const text = (result: unknown) => (result as { content: { text: string }[] }).content[0]!.text;

/** The listed tools, without the ones for skills that everyone has. */
const connectorTools = async (client: Client) =>
  (await client.listTools()).tools.filter((tool) => !tool.name.startsWith("skills__"));

describe("auth and API", () => {
  it("serves health checks without auth", async () => {
    expect((await fetch(`${server.url}/healthz`)).status).toBe(200);
    expect((await fetch(`${server.url}/readyz`)).status).toBe(200);
  });

  it("requires a session, and a CSRF header for mutations", async () => {
    expect((await fetch(`${server.url}/api/me`)).status).toBe(401);
    const alice = await loginAs("alice");
    expect((await alice.request("/api/me")).body).toMatchObject({
      email: "alice@example.com",
      isAdmin: true,
    });
    const forged = await fetch(`${server.url}/api/tokens`, {
      method: "POST",
      headers: { cookie: alice.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(forged.status).toBe(403);
  });

  it("keeps users apart and limits admin pages to admins", async () => {
    const alice = await loginAs("alice");
    const bob = await loginAs("bob");
    const { body: install } = await alice.request("/api/installs", "POST", { connectorId: "echo" });
    expect((await bob.request(`/api/installs/${install.id}`)).status).toBe(404);
    expect((await bob.request(`/api/installs/${install.id}`, "DELETE")).status).toBe(404);
    expect((await bob.request("/api/admin/users")).status).toBe(403);
    expect((await alice.request("/api/admin/users")).body).toHaveLength(2);
    await alice.request(`/api/installs/${install.id}`, "DELETE");
  });

  it("sends security headers", async () => {
    const response = await fetch(`${server.url}/healthz`);
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    // BASE_URL is http in tests, so no HSTS.
    expect(response.headers.get("strict-transport-security")).toBeNull();
  });

  it("signs out on POST with the CSRF header only", async () => {
    const alice = await loginAs("alice");
    const forged = await fetch(`${server.url}/auth/logout`, {
      method: "POST",
      headers: { cookie: alice.cookie },
    });
    expect(forged.status).toBe(403);
    expect((await alice.request("/api/me")).status).toBe(200);

    expect((await alice.request("/auth/logout", "POST")).status).toBe(204);
    expect((await fetch(`${server.url}/auth/logout`)).status).toBe(404);
  });
});

describe("MCP endpoint", () => {
  it("rejects missing and unknown tokens", async () => {
    for (const authorization of ["", `Bearer mb_${"a".repeat(32)}`]) {
      const response = await fetch(`${server.url}/mcp`, {
        method: "POST",
        headers: { authorization },
      });
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
    }
  });

  it.each(["http", "sse"] as const)("lists and calls tools over %s", async (kind) => {
    const user = await loginAs(`carol-${kind}`);
    const { body: token } = await user.request("/api/tokens", "POST", { name: "t" });
    const client = await connect(token.token, kind);
    expect(await connectorTools(client)).toEqual([]);

    const changed = new Promise((resolve) =>
      client.setNotificationHandler(ToolListChangedNotificationSchema, resolve),
    );
    // The notification needs the client's event stream, which opens after connect resolves.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const { body: first } = await user.request("/api/installs", "POST", { connectorId: "echo" });
    await changed;

    expect((await connectorTools(client)).map((t) => t.name)).toEqual(["echo__echo"]);
    const call = { name: "echo__echo", arguments: { message: "hi" } };
    expect(text(await client.callTool(call))).toBe("hi");
    expect((await client.callTool({ ...call, arguments: {} })).isError).toBe(true);

    await user.request("/api/installs", "POST", { connectorId: "echo" });
    expect((await connectorTools(client)).map((t) => t.name)).toEqual([
      "echo__echo",
      "echo_2__echo",
    ]);
    await user.request(`/api/installs/${first.id}`, "PATCH", { enabled: false });
    expect((await connectorTools(client)).map((t) => t.name)).toEqual(["echo_2__echo"]);

    await user.request(`/api/tokens/${token.id}`, "DELETE");
    await expect(client.listTools()).rejects.toThrow();
    await client.close();
  });

  it("stores only a hash of each token", async () => {
    const user = await loginAs("dave");
    const { body } = await user.request("/api/tokens", "POST", { name: "t" });
    expect(JSON.stringify(server.db.select().from(tokens).all())).not.toContain(body.token);
    expect((await user.request("/api/tokens")).body[0]).not.toHaveProperty("token");
  });

  it("rate limits per token", async () => {
    const limited = await startApp(provider.oidc.issuer.url!, {
      env: { RATE_LIMIT_PER_MINUTE: "1" },
    });
    const user = await login(limited);
    const { body } = await user.request("/api/tokens", "POST", { name: "t" });
    const post = () =>
      fetch(`${limited.url}/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${body.token}` },
      });
    expect((await post()).status).toBe(400);
    expect((await post()).status).toBe(429);
    await limited.app.close();
  });
});

describe("Google Calendar", () => {
  it("connects over OAuth, calls tools and handles a revoked grant", async () => {
    const user = await loginAs("erin");
    const { body: created } = await user.request("/api/installs", "POST", {
      connectorId: "google-calendar",
    });
    const path = `/api/installs/${created.id}`;
    expect(created.status).toBe("disconnected");
    expect(JSON.stringify(created)).not.toContain("shared-secret");
    expect((await user.request(path, "PATCH", { config: { client_id: "mine" } })).status).toBe(400);

    const config = { default_calendar_id: "team" };
    expect((await user.request(path, "PATCH", { config })).status).toBe(400);
    expect((await user.request(`${path}/options`)).status).toBe(400);

    const start = await user.request(`${path}/oauth/start`);
    const authorize = new URL(start.location!);
    expect(authorize.searchParams.get("redirect_uri")).toBe(
      "http://localhost:8080/oauth/callback/google",
    );
    const callback = `/oauth/callback/google?code=abc&state=${authorize.searchParams.get("state")}`;
    expect((await user.request(callback)).location).toBe(`/installs/${created.id}?oauth=connected`);
    expect((await user.request(callback)).status).toBe(400);
    expect((await user.request(path)).body.status).toBe("connected");
    expect((await user.request(`${path}/test`, "POST")).body.ok).toBe(true);

    expect((await user.request(`${path}/options`)).body).toEqual({
      default_calendar_id: [
        { value: "", label: "Me (primary)" },
        { value: "team", label: "Team (read-only)" },
      ],
    });
    expect((await user.request(path, "PATCH", { config })).body).toMatchObject({
      config,
      connected: true,
      status: "connected",
    });

    const { body: token } = await user.request("/api/tokens", "POST", { name: "t" });
    const client = await connect(token.token);
    // All seven but delete_event, which starts switched off.
    expect(await connectorTools(client)).toHaveLength(6);

    const event = await client.callTool({
      name: "google_calendar__create_event",
      arguments: { summary: "s", start: "2026-01-01T10:00:00", end: "2026-01-01T11:00:00" },
    });
    expect(event.isError).toBeFalsy();
    expect(JSON.stringify(server.db.select().from(installSecrets).all())).not.toContain(
      '"refresh"',
    );
    expect(JSON.parse(google.calls.at(-1)!.body!).start).toEqual({
      dateTime: "2026-01-01T10:00:00",
      timeZone: "Europe/London",
      date: null,
    });

    expect(google.calls.at(-1)!.url).toContain("/calendars/team/events");

    await client.callTool({
      name: "google_calendar__create_event",
      arguments: {
        summary: "s",
        start: "2026-01-01T10:00:00",
        end: "2026-01-01T11:00:00",
        timeZone: "Asia/Tokyo",
      },
    });
    expect(JSON.parse(google.calls.at(-1)!.body!).start.timeZone).toBe("Asia/Tokyo");

    google.refreshError = "invalid_grant";
    const failed = await client.callTool({
      name: "google_calendar__list_calendars",
      arguments: {},
    });
    expect(failed.isError).toBe(true);
    expect(text(failed)).toContain("Connect");
    expect((await user.request(path)).body.status).toBe("disconnected");
    await client.close();
  });
});

describe("password login", () => {
  const credentials = { username: "root", password: "correct horse" };
  const env = {
    OIDC_ISSUER: "",
    OIDC_CLIENT_ID: "",
    OIDC_CLIENT_SECRET: "",
    ADMIN_USERNAME: credentials.username,
    ADMIN_PASSWORD: credentials.password,
  };
  const attempt = (app: TestApp, body: object, headers: Record<string, string> = {}) =>
    fetch(`${app.url}/auth/password`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-requested-with": "mcpberth", ...headers },
      body: JSON.stringify(body),
    });

  it("signs in the admin without OIDC", async () => {
    const local = await startApp("", { env });
    expect(await (await fetch(`${local.url}/auth/methods`)).json()).toEqual({
      oidc: false,
      password: true,
    });
    expect((await fetch(`${local.url}/auth/login`)).status).toBe(404);
    expect((await attempt(local, { ...credentials, password: "wrong" })).status).toBe(401);
    expect((await attempt(local, credentials, { "x-requested-with": "" })).status).toBe(403);

    const response = await attempt(local, credentials);
    expect(response.status).toBe(204);
    const cookie = response.headers.getSetCookie()[0]!.split(";")[0]!;
    const get = (path: string) => fetch(local.url + path, { headers: { cookie } });
    expect(await (await get("/api/me")).json()).toMatchObject({ email: "root", isAdmin: true });

    const created = await fetch(`${local.url}/api/tokens`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", "x-requested-with": "mcpberth" },
      body: JSON.stringify({ name: "t" }),
    });
    const { token } = (await created.json()) as { token: string };
    const post = () =>
      fetch(`${local.url}/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      });
    expect((await post()).status).toBe(400);
    await local.app.close();
  });

  it("limits repeated attempts", async () => {
    const local = await startApp("", { env });
    for (let i = 0; i < 10; i++) await attempt(local, { ...credentials, password: "wrong" });
    expect((await attempt(local, credentials)).status).toBe(429);
    await local.app.close();
  });

  it("tells clients apart by X-Forwarded-For only when the proxy is trusted", async () => {
    const forwarded = (ip: string) => ({ "x-forwarded-for": ip });
    const local = await startApp("", { env });
    for (let i = 0; i < 10; i++) {
      await attempt(local, { ...credentials, password: "wrong" }, forwarded(`10.0.0.${i}`));
    }
    expect((await attempt(local, credentials, forwarded("10.0.0.99"))).status).toBe(429);
    await local.app.close();

    const proxied = await startApp("", { env: { ...env, TRUST_PROXY: "true" } });
    for (let i = 0; i < 10; i++) {
      await attempt(proxied, { ...credentials, password: "wrong" }, forwarded("10.0.0.1"));
    }
    expect((await attempt(proxied, credentials, forwarded("10.0.0.1"))).status).toBe(429);
    expect((await attempt(proxied, credentials, forwarded("10.0.0.2"))).status).toBe(204);
    await proxied.app.close();
  });

  it("is off unless configured", async () => {
    expect((await attempt(server, credentials)).status).toBe(404);
  });
});

describe("monitoring", () => {
  it("records calls per user and exposes them without arguments", async () => {
    const app = await startApp(provider.oidc.issuer.url!, {
      env: { METRICS_TOKEN: "m".repeat(16) },
    });
    Object.assign(provider.user, { sub: "alice", email: "alice@example.com", name: "Alice" });
    const alice = await login(app);
    Object.assign(provider.user, { sub: "bob", email: "bob@example.com", name: "Bob" });
    const bob = await login(app);
    await bob.request("/api/installs", "POST", { connectorId: "echo" });
    const { body: token } = await bob.request("/api/tokens", "POST", { name: "t" });
    const client = new Client({ name: "test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${app.url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token.token}` } },
      }),
    );
    await client.callTool({ name: "echo__echo", arguments: { message: "private-words" } });
    await client.callTool({ name: "echo__echo", arguments: {} });
    await client.close();

    const { body: usage } = await bob.request("/api/usage");
    expect(usage.tools).toMatchObject([{ tool: "echo", calls: 2, failures: 1 }]);
    expect(usage.recentFailures).toMatchObject([{ outcome: "invalid_input" }]);
    expect(JSON.stringify(usage)).not.toContain("private-words");
    expect((await alice.request("/api/usage")).body.tools).toEqual([]);
    expect((await alice.request("/api/admin/usage")).body).toMatchObject([{ calls: 2 }]);
    expect((await bob.request("/api/admin/usage")).status).toBe(403);
    expect((await bob.request("/api/usage?days=365")).status).toBe(400);

    expect((await fetch(`${app.url}/metrics`)).status).toBe(401);
    const metrics = await fetch(`${app.url}/metrics`, {
      headers: { authorization: `Bearer ${"m".repeat(16)}` },
    });
    const text = await metrics.text();
    expect(text).toContain(
      'mcpberth_tool_calls_total{connector="echo",tool="echo",outcome="success"} 1',
    );
    expect(text).not.toContain("bob@");
    await app.app.close();
  });

  it("keeps metrics off without a token", async () => {
    expect((await fetch(`${server.url}/metrics`)).status).toBe(404);
  });
});

describe("Google client configuration", () => {
  const install = { connectorId: "google-calendar" };

  it("marks Google connectors unavailable without it", async () => {
    const app = await startApp(provider.oidc.issuer.url!);
    const user = await login(app);
    const { body: catalog } = await user.request("/api/catalog");
    const byId = Object.fromEntries(catalog.map((c: { id: string }) => [c.id, c]));
    expect(byId["google-calendar"].unavailable).toContain("GOOGLE_CLIENT_ID");
    expect(byId.echo.unavailable).toBeUndefined();
    expect(byId.gmail.unavailable).toContain("GOOGLE_CLIENT_ID");
    expect(byId.opencode.unavailable).toBeUndefined();
    const refused = await user.request("/api/installs", "POST", install);
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain("GOOGLE_CLIENT_SECRET");
    await app.app.close();
  });

  it("starts risky tools switched off", async () => {
    const user = await loginAs("gina");
    const { body } = await user.request("/api/installs", "POST", { connectorId: "gmail" });
    const off = body.tools.filter((tool: { enabled: boolean }) => !tool.enabled);
    expect(off.map((tool: { name: string }) => tool.name)).toEqual(["send_message"]);
  });

  it("requires reconnecting after the client changes", async () => {
    google.refreshError = undefined;
    const app = await startApp(provider.oidc.issuer.url!, { fetch: fakeGoogle, env: googleEnv });
    const user = await login(app);
    const { body: created } = await user.request("/api/installs", "POST", install);
    const path = `/api/installs/${created.id}`;
    const start = await user.request(`${path}/oauth/start`);
    const state = new URL(start.location!).searchParams.get("state");
    await user.request(`/oauth/callback/google?code=abc&state=${state}`);
    expect((await user.request(path)).body.status).toBe("connected");

    await user.request(path, "PATCH", { config: { default_calendar_id: "team" } });
    const gone = await user.request(`${path}/oauth/disconnect`, "POST");
    expect(gone.body).toMatchObject({ connected: false, config: {} });
    const again = await user.request(`${path}/oauth/start`);
    const next = new URL(again.location!).searchParams.get("state");
    await user.request(`/oauth/callback/google?code=abc&state=${next}`);

    app.db.delete(installSecrets).where(eq(installSecrets.key, "oauth_client_id")).run();
    expect((await user.request(path)).body.status).toBe("disconnected");
    await app.app.close();
  });
});

describe("per-tool switches", () => {
  it("hides and refuses a tool on one install only", async () => {
    const user = await loginAs("frank");
    const add = () => user.request("/api/installs", "POST", { connectorId: "echo" });
    const { body: work } = await add();
    await add();
    const path = `/api/installs/${work.id}`;
    const bad = await user.request(path, "PATCH", { disabledTools: ["nope"] });
    expect(bad.status).toBe(400);

    const { body } = await user.request(path, "PATCH", { disabledTools: ["echo"] });
    expect(body.tools).toMatchObject([{ name: "echo", enabled: false }]);

    const { body: token } = await user.request("/api/tokens", "POST", { name: "t" });
    const client = await connect(token.token);
    expect((await connectorTools(client)).map((tool) => tool.name)).toEqual(["echo_2__echo"]);
    await expect(
      client.callTool({ name: "echo__echo", arguments: { message: "x" } }),
    ).rejects.toThrow("Unknown tool");

    await user.request(path, "PATCH", { disabledTools: [] });
    expect(await connectorTools(client)).toHaveLength(2);
    await client.close();
  });
});
