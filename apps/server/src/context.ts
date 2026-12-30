import type { Db } from "./db/index.js";
import type { Env } from "./env.js";
import type { Sessions } from "./mcp/sessions.js";
import type { Installs } from "./services/installs.js";
import type { Monitoring } from "./services/monitoring.js";
import type { Skills } from "./services/skills.js";
import type { Tokens } from "./services/tokens.js";

export interface AppContext {
  env: Env;
  db: Db;
  installs: Installs;
  tokens: Tokens;
  sessions: Sessions;
  monitoring: Monitoring;
  skills: Skills;
}
