import { buildApp } from "./app.js";
import { openDatabase } from "./db/index.js";
import { loadEnv, type Env } from "./env.js";

let env: Env;
try {
  env = loadEnv();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const app = await buildApp(env, openDatabase(env.DATA_DIR));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}

await app.listen({ port: env.PORT, host: "0.0.0.0" });
