import { randomBytes } from "node:crypto";
import { adminResetPasswordSchema, createInviteSchema, type InviteDto } from "@envelopr/shared";
import { asc, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../context.ts";
import { invites, user } from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { notFound } from "../lib/errors.ts";
import { disableUserTwoFactor, setUserPassword } from "../lib/users.ts";

export function generateInviteToken() {
  return randomBytes(24).toString("base64url");
}

function toInviteDto(row: typeof invites.$inferSelect): InviteDto {
  return {
    id: row.id,
    token: row.token,
    email: row.email,
    expiresAt: row.expiresAt.toISOString(),
    usedAt: row.usedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function adminRoutes(app: FastifyInstance, deps: AppDeps & { guards: Guards }) {
  const { db, auth, guards } = deps;
  const admin = { preHandler: guards.requireInstanceAdmin };

  app.get("/api/admin/users", admin, async () => {
    const rows = await db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        isInstanceAdmin: user.isInstanceAdmin,
        twoFactorEnabled: user.twoFactorEnabled,
        createdAt: user.createdAt,
      })
      .from(user)
      .orderBy(asc(user.name));
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  });

  app.post<{ Params: { userId: string } }>(
    "/api/admin/users/:userId/reset-password",
    admin,
    async (request, reply) => {
      const input = adminResetPasswordSchema.parse(request.body);
      await setUserPassword(db, auth, request.params.userId, input.newPassword);
      await audit(db, {
        // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
        userId: request.user!.id,
        action: "user.password_reset",
        entityType: "user",
        entityId: request.params.userId,
      });
      return reply.status(204).send();
    },
  );

  app.post<{ Params: { userId: string } }>(
    "/api/admin/users/:userId/disable-2fa",
    admin,
    async (request, reply) => {
      const { userId } = request.params;
      await db.transaction(async (tx) => {
        await disableUserTwoFactor(tx, userId);
        await audit(tx, {
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "user.two_factor_disabled",
          entityType: "user",
          entityId: userId,
        });
      });
      return reply.status(204).send();
    },
  );

  app.get("/api/admin/invites", admin, async () => {
    const rows = await db.select().from(invites).orderBy(desc(invites.createdAt));
    return rows.map(toInviteDto);
  });

  app.post("/api/admin/invites", admin, async (request, reply) => {
    const input = createInviteSchema.parse(request.body ?? {});
    const [row] = await db
      .insert(invites)
      .values({
        token: generateInviteToken(),
        email: input.email ?? null,
        // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
        createdBy: request.user!.id,
        expiresAt: new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000),
      })
      .returning();
    if (!row) throw new Error("Invite insert returned no row");
    reply.status(201);
    return toInviteDto(row);
  });

  app.delete<{ Params: { inviteId: string } }>(
    "/api/admin/invites/:inviteId",
    admin,
    async (request, reply) => {
      const deleted = await db
        .delete(invites)
        .where(eq(invites.id, request.params.inviteId))
        .returning({ id: invites.id })
        .catch(() => []);
      if (deleted.length === 0) throw notFound("Nie ma takiego zaproszenia");
      return reply.status(204).send();
    },
  );
}
