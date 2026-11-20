import path from "node:path";
import { todayIso } from "@envelopr/shared";
import { buildApp } from "./app.ts";
import { createAuth } from "./auth/auth.ts";
import { loadConfig } from "./config.ts";
import { createDatabase } from "./db/index.ts";
import { postDueSchedules } from "./services/schedules.ts";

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

const appUrl = new URL(config.APP_URL);
if (
  appUrl.protocol === "http:" &&
  appUrl.hostname !== "localhost" &&
  appUrl.hostname !== "127.0.0.1"
) {
  app.log.warn(
    { hostname: appUrl.hostname },
    "Passkeys require HTTPS when APP_URL uses a non-localhost hostname.",
  );
}

if (database.kind === "pglite") {
  app.log.warn(
    `Using embedded PGlite database in ${path.resolve(config.DATA_DIR, "pglite")} — set DATABASE_URL to use PostgreSQL.`,
  );
}

let posting: Promise<void> | undefined;
function postScheduledTransactions() {
  if (posting) return;
  posting = postDueSchedules(database.db, todayIso(), (scheduleId, err) => {
    app.log.error({ scheduleId, err }, "Failed to post a scheduled transaction");
  })
    .catch((err) => app.log.error({ err }, "Failed to check scheduled transactions"))
    .finally(() => {
      posting = undefined;
    });
}
const timer = setInterval(postScheduledTransactions, 60_000).unref();

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`);
  clearInterval(timer);
  await posting;
  await app.close();
  await database.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ host: config.HOST, port: config.PORT });
postScheduledTransactions();
