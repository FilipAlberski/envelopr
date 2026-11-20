/**
 * Admin CLI — for when you're locked out or have no web access.
 *
 *   node src/cli.ts disable-2fa <email>
 *   node src/cli.ts reset-password <email> [new-password]
 *   node src/cli.ts create-invite [email]
 *   node src/cli.ts make-admin <email>
 *
 * In Docker: docker exec -it envelopr envelopr reset-password you@example.com
 */
import { randomBytes } from "node:crypto";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { passwordSchema } from "@envelopr/shared";
import { eq } from "drizzle-orm";
import { createAuth } from "./auth/auth.ts";
import { loadConfig } from "./config.ts";
import { createDatabase } from "./db/index.ts";
import { invites, user } from "./db/schema.ts";
import { disableUserTwoFactor, findUserByEmail, setUserPassword } from "./lib/users.ts";
import { generateInviteToken } from "./routes/admin.ts";

const [command, ...args] = process.argv.slice(2);

function usage(): never {
  console.log(`Usage:
  reset-password <email> [new-password]   Set a new password (random if omitted) and log out everywhere
  disable-2fa <email>                    Disable two-factor authentication and log out everywhere
  create-invite [email]                   Create a 7-day invite link
  make-admin <email>                      Grant instance admin rights`);
  process.exit(command ? 1 : 0);
}

async function main() {
  if (!command || command === "help" || command === "--help") usage();
  const config = loadConfig({ ...process.env, LOG_LEVEL: "silent" });
  const database = createDatabase({
    url: config.DATABASE_URL,
    pgliteDir: path.join(config.DATA_DIR, "pglite"),
  });
  await database.migrate();
  const { db } = database;

  try {
    switch (command) {
      case "reset-password": {
        const email = args[0];
        if (!email) usage();
        const target = await findUserByEmail(db, email);
        if (!target) throw new Error(`No user with email ${email}`);
        let password = args[1];
        if (!password && process.stdin.isTTY) {
          const rl = createInterface({ input: process.stdin, output: process.stdout });
          password = (await rl.question("New password (empty = generate): ")).trim() || undefined;
          rl.close();
        }
        const generated = !password;
        password ??= randomBytes(12).toString("base64url");
        passwordSchema.parse(password);
        await setUserPassword(db, createAuth(db, config), target.id, password);
        console.log(`Password for ${target.email} has been reset. All sessions were logged out.`);
        if (generated) console.log(`New password: ${password}`);
        break;
      }
      case "disable-2fa": {
        const email = args[0];
        if (!email) usage();
        await db.transaction(async (tx) => {
          const target = await findUserByEmail(tx, email);
          if (!target) throw new Error(`No user with email ${email}`);
          await disableUserTwoFactor(tx, target.id);
        });
        console.log(
          `Two-factor authentication for ${email} has been disabled. All sessions were logged out.`,
        );
        break;
      }
      case "create-invite": {
        const [row] = await db
          .insert(invites)
          .values({
            token: generateInviteToken(),
            email: args[0]?.toLowerCase() ?? null,
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          })
          .returning();
        console.log(`Invite link (valid 7 days):\n${config.APP_URL}/register?invite=${row?.token}`);
        break;
      }
      case "make-admin": {
        const email = args[0];
        if (!email) usage();
        const updated = await db
          .update(user)
          .set({ isInstanceAdmin: true })
          .where(eq(user.email, email.toLowerCase()))
          .returning({ id: user.id });
        if (updated.length === 0) throw new Error(`No user with email ${email}`);
        console.log(`${email} is now an instance admin.`);
        break;
      }
      default:
        usage();
    }
  } finally {
    await database.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
