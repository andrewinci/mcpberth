import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tokens } from "../src/db/schema.js";
import { login, startApp, startOidc, type TestApp } from "./helpers.js";

const redirectUri = "https://oauth-redirect.googleusercontent.com/r/abc";

let provider: Awaited<ReturnType<typeof startOidc>>;
let server: TestApp;
let user: Awaited<ReturnType<typeof login>>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response | Promise<Response>): Promise<any> =>
  (await response).json();

beforeAll(async () => {
  provider = await startOidc();
  server = await startApp(provider.oidc.issuer.url!);
  user = await login(server);
});

afterAll(async () => {
  await server.app.close();
  await provider.oidc.stop();
});

const post = (path: string, fields: Record<string, string>, headers = {}) =>
  fetch(server.url + path, { method: "POST", headers, body: new URLSearchParams(fields) });

const register = (body: object) =>
  fetch(`${server.url}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** Registers as Gemini would and gets as far as the user's consent. */
async function authorize(approve: boolean, method = "client_secret_basic") {
  const client = await json(
    register({
      client_name: "Google",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: method,
    }),
  );
  const verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: redirectUri,
    state: "xyz",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: "http://localhost:8080/mcp",
  });
  const page = await fetch(`${server.url}/oauth/authorize?${query}`, { redirect: "manual" });
  const id = new URL(page.headers.get("location")!, server.url).searchParams.get("request");
  const path = `/api/oauth/requests/${id}`;
  expect((await user.request(path)).body).toEqual({
    clientName: "Google",
    redirectHost: "oauth-redirect.googleusercontent.com",
  });
  const decided = await user.request(path, "POST", { approve });
  const back = new URL(decided.body.redirectTo);
  const exchange = {
    grant_type: "authorization_code",
    client_id: client.client_id,
    ...(client.client_secret && { client_secret: client.client_secret }),
    code: back.searchParams.get("code") ?? "",
    code_verifier: verifier,
    redirect_uri: redirectUri,
  };
  return { client, back, exchange, path };
}

async function toolsWith(token: string) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  const { tools } = await client.listTools();
  await client.close();
  return tools;
}

describe("OAuth for connected apps", () => {
  it("publishes discovery metadata", async () => {
    const resource = await json(fetch(`${server.url}/.well-known/oauth-protected-resource/mcp`));
    expect(resource.authorization_servers).toEqual(["http://localhost:8080"]);
    const metadata = await json(fetch(`${server.url}/.well-known/oauth-authorization-server`));
    expect(metadata.registration_endpoint).toBe("http://localhost:8080/oauth/register");
    expect((await fetch(`${server.url}/.well-known/openid-configuration`)).status).toBe(404);
  });

  it("only registers redirects to Google or this machine", async () => {
    for (const uri of [
      "https://evil.example.com/cb",
      "https://oauth-redirect.googleusercontent.com.evil.com/r/x",
      "http://oauth-redirect.googleusercontent.com/r/x",
    ]) {
      expect((await register({ redirect_uris: [uri] })).status).toBe(400);
    }
    expect((await register({ redirect_uris: ["http://localhost:1234/cb"] })).status).toBe(201);
  });

  it("connects an app, refreshes, and can be revoked from the UI", async () => {
    await user.request("/api/installs", "POST", { connectorId: "echo" });
    const { client, back, exchange, path } = await authorize(true);
    expect(back.searchParams.get("state")).toBe("xyz");
    expect(back.searchParams.get("iss")).toBe("http://localhost:8080");
    expect((await user.request(path, "POST", { approve: true })).status).toBe(404);

    const response = await post("/oauth/token", exchange);
    const issued = await json(response);
    expect(response.status).toBe(200);
    expect(await toolsWith(issued.access_token)).toHaveLength(1);
    expect((await post("/oauth/token", exchange)).status).toBe(400);

    const basic = Buffer.from(`${client.client_id}:${client.client_secret}`).toString("base64");
    const renewed = await json(
      post(
        "/oauth/token",
        { grant_type: "refresh_token", refresh_token: issued.refresh_token },
        { authorization: `Basic ${basic}` },
      ),
    );
    expect(renewed.refresh_token).toBe(issued.refresh_token);
    await expect(toolsWith(issued.access_token)).rejects.toThrow();
    expect(await toolsWith(renewed.access_token)).toHaveLength(1);

    const { body: list } = await user.request("/api/tokens");
    expect(list).toMatchObject([{ name: "Google", app: true }]);
    await user.request(`/api/tokens/${list[0].id}`, "DELETE");
    await expect(toolsWith(renewed.access_token)).rejects.toThrow();
    const after = await post("/oauth/token", {
      grant_type: "refresh_token",
      refresh_token: issued.refresh_token,
      client_id: client.client_id,
      client_secret: client.client_secret,
    });
    expect((await json(after)).error).toBe("invalid_grant");
  });

  it("expires access tokens and rotates refresh tokens of public clients", async () => {
    const { client, exchange } = await authorize(true, "none");
    const issued = await json(post("/oauth/token", exchange));
    server.db.update(tokens).set({ expiresAt: 1 }).run();
    await expect(toolsWith(issued.access_token)).rejects.toThrow();
    const refresh = () =>
      post("/oauth/token", {
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: issued.refresh_token,
      });
    expect((await json(refresh())).refresh_token).not.toBe(issued.refresh_token);
    expect((await refresh()).status).toBe(400);
  });

  it("refuses a wrong verifier, a wrong secret and a denied request", async () => {
    const first = await authorize(true);
    const bad = await post("/oauth/token", { ...first.exchange, code_verifier: "nope" });
    expect((await json(bad)).error).toBe("invalid_grant");

    const second = await authorize(true);
    const wrong = await post("/oauth/token", { ...second.exchange, client_secret: "nope" });
    expect(wrong.status).toBe(401);

    const denied = await authorize(false);
    expect(denied.back.searchParams.get("error")).toBe("access_denied");
  });

  it("does not redirect for an unregistered address, nor consent without CSRF header", async () => {
    const { client } = await authorize(false);
    const query = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: "https://evil.example.com",
    });
    const page = await fetch(`${server.url}/oauth/authorize?${query}`, { redirect: "manual" });
    expect(page.status).toBe(400);
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    const forged = await fetch(`${server.url}/api/oauth/requests/x`, {
      method: "POST",
      headers: { cookie: user.cookie, "content-type": "application/json" },
      body: JSON.stringify({ approve: true }),
    });
    expect(forged.status).toBe(403);
  });
});
