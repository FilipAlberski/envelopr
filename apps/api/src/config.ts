import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

const booleanFromEnv = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((v) => v === "true" || v === "1" || v === "yes");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Public URL the app is reached at, e.g. https://budget.home.lan */
  APP_URL: z.url().default("http://localhost:3000"),
  /** postgres://user:pass@host:5432/db — when empty, an embedded PGlite database in DATA_DIR is used. */
  DATABASE_URL: z.string().optional(),
  DATA_DIR: z.string().default("./data"),
  /** Secret used to sign session cookies. At least 32 characters. */
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters").optional(),
  /** Allow anyone who can reach the instance to sign up without an invite. */
  ALLOW_REGISTRATION: booleanFromEnv.default(false),
  SESSION_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  /** Directory with the built web app; served when present. */
  WEB_DIST: z.string().optional(),
  /** Extra origins allowed to call the auth API (comma separated), e.g. the Vite dev server. */
  TRUSTED_ORIGINS: z.string().optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

export type Env = z.infer<typeof envSchema>;

export interface Config extends Omit<Env, "AUTH_SECRET" | "TRUSTED_ORIGINS"> {
  AUTH_SECRET: string;
  trustedOrigins: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(
    Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== "")),
  );
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${details.join("\n")}`);
  }
  const cfg = parsed.data;

  let secret = cfg.AUTH_SECRET;
  if (!secret) {
    if (cfg.NODE_ENV === "production") {
      throw new Error(
        "AUTH_SECRET is required in production. Generate one with: openssl rand -base64 48",
      );
    }
    secret = devSecret(cfg.DATA_DIR);
  }

  const trustedOrigins = [
    new URL(cfg.APP_URL).origin,
    ...(cfg.TRUSTED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  ];
  if (cfg.NODE_ENV === "development") trustedOrigins.push("http://localhost:5173");

  return { ...cfg, AUTH_SECRET: secret, trustedOrigins };
}

/** Development only: keep a generated secret in DATA_DIR so sessions survive restarts. */
function devSecret(dataDir: string): string {
  const file = path.join(dataDir, "dev-auth-secret");
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    const secret = randomBytes(32).toString("base64");
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, secret, { mode: 0o600 });
    return secret;
  }
}
