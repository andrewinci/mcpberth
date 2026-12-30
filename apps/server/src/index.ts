import { buildApp } from "./app.js";
import { openDatabase } from "./db/index.js";
import { EgressPolicy, guardOutbound } from "./net/egress.js";
import { loadEnv, type Env } from "./env.js";

let env: Env;
try {
  env = loadEnv();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

// Before anything can connect anywhere.
const egress = new EgressPolicy(env.OUTBOUND_ALLOWED_HOSTS);
guardOutbound(egress, (target) => {
  console.warn(`Blocked outbound connection to ${target}: not in OUTBOUND_ALLOWED_HOSTS`);
});
if (env.OIDC_ISSUER && !egress.allowsUrl(env.OIDC_ISSUER)) {
  console.error(`Add the host of OIDC_ISSUER (${env.OIDC_ISSUER}) to OUTBOUND_ALLOWED_HOSTS.`);
  process.exit(1);
}

const app = await buildApp(env, openDatabase(env.DATA_DIR));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}

await app.listen({ port: env.PORT, host: "0.0.0.0" });
