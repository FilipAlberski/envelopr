import path from "node:path";
import { buildApp } from "./app.ts";
import { createAuth } from "./auth/auth.ts";
import { loadConfig } from "./config.ts";
import { createDatabase } from "./db/index.ts";

const config = loadConfig();
const database = createDatabase({
  url: config.DATABASE_URL,
  pgliteDir: path.join(config.DATA_DIR, "pglite"),
});

await database.migrate();
const auth = createAuth(database.db, config);
const app = await buildApp(
  { config, db: database.db, auth },
  { logger: { level: config.LOG_LEVEL } },
);

if (database.kind === "pglite") {
  app.log.warn(
    `Using embedded PGlite database in ${path.resolve(config.DATA_DIR, "pglite")} — set DATABASE_URL to use PostgreSQL.`,
  );
}

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  await database.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ host: config.HOST, port: config.PORT });
