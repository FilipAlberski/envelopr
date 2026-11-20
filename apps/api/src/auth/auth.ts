import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { Config } from "../config.ts";
import type { Db } from "../db/index.ts";
import { account, session, user, verification } from "../db/schema.ts";

/** Internal header carrying the client IP resolved by Fastify. */
export const CLIENT_IP_HEADER = "x-envelopr-client-ip";

export function createAuth(db: Db, config: Config) {
  return betterAuth({
    appName: "Envelopr",
    baseURL: config.APP_URL,
    basePath: "/api/auth",
    secret: config.AUTH_SECRET,
    trustedOrigins: config.trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user, session, account, verification },
    }),
    emailAndPassword: {
      enabled: true,
      // Public sign-up is handled by our own /api/register endpoint (first user / invites).
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 256,
    },
    user: {
      additionalFields: {
        isInstanceAdmin: { type: "boolean", defaultValue: false, input: false },
      },
    },
    session: {
      // Long, sliding sessions: log in once per device and stay logged in while you use it.
      expiresIn: 60 * 60 * 24 * config.SESSION_DAYS,
      updateAge: 60 * 60 * 24,
    },
    rateLimit: {
      enabled: config.NODE_ENV === "production",
    },
    advanced: {
      // Set by our Fastify bridge from request.ip (which honours trustProxy); never client-supplied.
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type SessionUser = Auth["$Infer"]["Session"]["user"];
