import { count, eq } from "drizzle-orm";
import type { Auth } from "../auth/auth.ts";
import type { Db, DbOrTx } from "../db/index.ts";
import { session, twoFactor, user } from "../db/schema.ts";
import { conflict, notFound } from "./errors.ts";

export interface NewUser {
  name: string;
  email: string;
  password: string;
  isInstanceAdmin?: boolean;
}

export async function countUsers(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(user);
  return row?.n ?? 0;
}

export async function findUserByEmail(db: DbOrTx, email: string) {
  const [row] = await db.select().from(user).where(eq(user.email, email.toLowerCase())).limit(1);
  return row ?? null;
}

/** Creates a user with an email/password credential, bypassing the (disabled) public sign-up. */
export async function createUserWithPassword(db: Db, auth: Auth, input: NewUser) {
  const email = input.email.toLowerCase();
  if (await findUserByEmail(db, email)) {
    throw conflict("Konto z tym adresem email już istnieje", "email_taken");
  }
  const ctx = await auth.$context;
  const hash = await ctx.password.hash(input.password);
  const created = await ctx.internalAdapter.createUser(
    {
      name: input.name,
      email,
      emailVerified: false,
      isInstanceAdmin: input.isInstanceAdmin ?? false,
    },
    { method: "email-password" },
  );
  await ctx.internalAdapter.linkAccount({
    userId: created.id,
    providerId: "credential",
    accountId: created.id,
    password: hash,
  });
  return created;
}

/** Sets a new password and logs the user out everywhere. */
export async function setUserPassword(db: Db, auth: Auth, userId: string, newPassword: string) {
  const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId));
  if (!existing) throw notFound("Nie ma takiego użytkownika");
  const ctx = await auth.$context;
  const hash = await ctx.password.hash(newPassword);
  const accounts = await ctx.internalAdapter.findAccounts(userId);
  if (accounts.some((a) => a.providerId === "credential")) {
    await ctx.internalAdapter.updatePassword(userId, hash);
  } else {
    await ctx.internalAdapter.linkAccount({
      userId,
      providerId: "credential",
      accountId: userId,
      password: hash,
    });
  }
  await ctx.internalAdapter.deleteUserSessions(userId);
}

/** Clears the second factor and revokes every session for the user. */
export async function disableUserTwoFactor(tx: DbOrTx, userId: string) {
  const [updated] = await tx
    .update(user)
    .set({ twoFactorEnabled: false })
    .where(eq(user.id, userId))
    .returning({ id: user.id });
  if (!updated) throw notFound("Nie ma takiego użytkownika");
  await tx.delete(twoFactor).where(eq(twoFactor.userId, userId));
  await tx.delete(session).where(eq(session.userId, userId));
}
