// Runs the built app against a mock OIDC provider that signs everyone in as an admin.
// For local evaluation only.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { OAuth2Server } from "oauth2-mock-server";

const host = process.env.TRY_HOST ?? "localhost";
const port = process.env.PORT ?? "8080";
const oidcPort = Number(process.env.OIDC_PORT ?? 8090);
const dataDir = resolve(process.env.DATA_DIR ?? "../../data");

// Keys are kept so that stored secrets and sessions survive restarts.
mkdirSync(dataDir, { recursive: true });
const keyFile = resolve(dataDir, "try-keys.json");
if (!existsSync(keyFile)) {
  const keys = {
    MCPHUB_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    SESSION_SECRET: randomBytes(32).toString("hex"),
  };
  writeFileSync(keyFile, JSON.stringify(keys), { mode: 0o600 });
}

const oidc = new OAuth2Server();
await oidc.issuer.keys.generate("RS256");
await oidc.start(oidcPort, host === "localhost" ? "127.0.0.1" : "0.0.0.0");
oidc.issuer.url = `http://${host}:${oidcPort}`;
oidc.service.on("beforeTokenSigning", (token: { payload: Record<string, unknown> }) => {
  Object.assign(token.payload, { sub: "dev", email: "dev@example.com", name: "Dev User" });
});

Object.assign(process.env, JSON.parse(readFileSync(keyFile, "utf8")), {
  BASE_URL: `http://${host}:${port}`,
  OIDC_ISSUER: oidc.issuer.url,
  OIDC_CLIENT_ID: "mcphub",
  OIDC_CLIENT_SECRET: "mock",
  ADMIN_EMAILS: "dev@example.com",
  DATA_DIR: dataDir,
});

const entry = "../dist/index.js";
await import(entry);
console.log(`\nmcphub is running: open http://${host}:${port}\n`);
