import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.js";

// Resolves both from src/db (dev) and from the bundled dist/index.js.
const here = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = join(here, here.endsWith("db") ? "../../drizzle" : "../drizzle");

export function openDatabase(dataDir: string | ":memory:") {
  if (dataDir !== ":memory:") mkdirSync(dataDir, { recursive: true });
  const sqlite = new Database(dataDir === ":memory:" ? dataDir : join(dataDir, "mcpberth.db"));
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });
  return db;
}

export type Db = ReturnType<typeof openDatabase>;
