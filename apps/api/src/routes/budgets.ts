import {
  addMemberSchema,
  type BudgetDto,
  type BudgetMemberDto,
  type BudgetRole,
  createBudgetSchema,
  updateBudgetSchema,
  updateMemberSchema,
} from "@envelopr/shared";
import { and, asc, count, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../context.ts";
import type { DbOrTx } from "../db/index.ts";
import { budgetMembers, budgets, user } from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.ts";
import { createSystemCategories } from "../services/ledger.ts";

type BudgetParams = { Params: { budgetId: string } };
type MemberParams = { Params: { budgetId: string; userId: string } };

/** Locks the budget's member rows and returns the number of owners. */
async function lockAndCountOwners(tx: DbOrTx, budgetId: string): Promise<number> {
  const rows = await tx
    .select({ role: budgetMembers.role })
    .from(budgetMembers)
    .where(eq(budgetMembers.budgetId, budgetId))
    .for("update");
  return rows.filter((r) => r.role === "owner").length;
}

export async function budgetRoutes(app: FastifyInstance, deps: AppDeps & { guards: Guards }) {
  const { db, guards } = deps;
  const viewer = guards.requireBudgetRole("viewer");
  const owner = guards.requireBudgetRole("owner");

  async function getBudgetDto(budgetId: string, userId: string): Promise<BudgetDto> {
    const memberCount = db
      .select({ n: count().as("n") })
      .from(budgetMembers)
      .where(eq(budgetMembers.budgetId, budgets.id));
    const [row] = await db
      .select({
        id: budgets.id,
        name: budgets.name,
        currency: budgets.currency,
        role: budgetMembers.role,
        assistantEnabled: budgets.assistantEnabled,
        createdAt: budgets.createdAt,
        memberCount: sql<number>`(${memberCount})::int`,
      })
      .from(budgets)
      .innerJoin(budgetMembers, eq(budgetMembers.budgetId, budgets.id))
      .where(and(eq(budgets.id, budgetId), eq(budgetMembers.userId, userId)));
    if (!row) throw notFound("Nie znaleziono budżetu");
    return { ...row, createdAt: row.createdAt.toISOString() };
  }

  app.get("/api/budgets", { preHandler: guards.requireUser }, async (request) => {
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by requireUser
    const userId = request.user!.id;
    const memberCount = db
      .select({ n: count().as("n") })
      .from(budgetMembers)
      .where(eq(budgetMembers.budgetId, budgets.id));
    const rows = await db
      .select({
        id: budgets.id,
        name: budgets.name,
        currency: budgets.currency,
        role: budgetMembers.role,
        assistantEnabled: budgets.assistantEnabled,
        createdAt: budgets.createdAt,
        memberCount: sql<number>`(${memberCount})::int`,
      })
      .from(budgets)
      .innerJoin(budgetMembers, eq(budgetMembers.budgetId, budgets.id))
      .where(eq(budgetMembers.userId, userId))
      .orderBy(asc(budgets.name));
    return rows.map((r): BudgetDto => ({ ...r, createdAt: r.createdAt.toISOString() }));
  });

  app.post("/api/budgets", { preHandler: guards.requireUser }, async (request, reply) => {
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by requireUser
    const userId = request.user!.id;
    const input = createBudgetSchema.parse(request.body);
    const budgetId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(budgets)
        .values({ name: input.name, currency: input.currency, createdBy: userId })
        .returning({ id: budgets.id });
      if (!created) throw new Error("Budget insert returned no row");
      await tx.insert(budgetMembers).values({ budgetId: created.id, userId, role: "owner" });
      await createSystemCategories(tx, created.id);
      await audit(tx, {
        budgetId: created.id,
        userId,
        action: "budget.create",
        entityType: "budget",
        entityId: created.id,
        data: { name: input.name, currency: input.currency },
      });
      return created.id;
    });
    reply.status(201);
    return getBudgetDto(budgetId, userId);
  });

  app.get<BudgetParams>("/api/budgets/:budgetId", { preHandler: viewer }, async (request) => {
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    return getBudgetDto(request.budget!.id, request.user!.id);
  });

  app.patch<BudgetParams>("/api/budgets/:budgetId", { preHandler: owner }, async (request) => {
    const input = updateBudgetSchema.parse(request.body);
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    const budget = request.budget!;
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    const userId = request.user!.id;
    if (input.name !== undefined || input.assistantEnabled !== undefined) {
      await db.transaction(async (tx) => {
        const [before] = await tx
          .select({ name: budgets.name, assistantEnabled: budgets.assistantEnabled })
          .from(budgets)
          .where(eq(budgets.id, budget.id))
          .for("update");
        const changes = {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.assistantEnabled !== undefined
            ? { assistantEnabled: input.assistantEnabled }
            : {}),
        };
        await tx.update(budgets).set(changes).where(eq(budgets.id, budget.id));
        await audit(tx, {
          budgetId: budget.id,
          userId,
          action: "budget.update",
          entityType: "budget",
          entityId: budget.id,
          data: {
            from: Object.fromEntries(
              Object.keys(changes).map((key) => [key, before?.[key as keyof typeof changes]]),
            ),
            to: changes,
          },
        });
      });
    }
    return getBudgetDto(budget.id, userId);
  });

  app.delete<BudgetParams>(
    "/api/budgets/:budgetId",
    { preHandler: owner },
    async (request, reply) => {
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      await db.delete(budgets).where(eq(budgets.id, request.budget!.id));
      return reply.status(204).send();
    },
  );

  // -------------------------------------------------------------------------
  // Members
  // -------------------------------------------------------------------------

  async function listMembers(budgetId: string): Promise<BudgetMemberDto[]> {
    const rows = await db
      .select({
        userId: user.id,
        name: user.name,
        email: user.email,
        role: budgetMembers.role,
        joinedAt: budgetMembers.createdAt,
      })
      .from(budgetMembers)
      .innerJoin(user, eq(user.id, budgetMembers.userId))
      .where(eq(budgetMembers.budgetId, budgetId))
      .orderBy(asc(user.name));
    return rows.map((r) => ({ ...r, joinedAt: r.joinedAt.toISOString() }));
  }

  app.get<BudgetParams>("/api/budgets/:budgetId/members", { preHandler: viewer }, (request) =>
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    listMembers(request.budget!.id),
  );

  app.post<BudgetParams>(
    "/api/budgets/:budgetId/members",
    { preHandler: owner },
    async (request, reply) => {
      const input = addMemberSchema.parse(request.body);
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budget = request.budget!;
      const [target] = await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, input.email))
        .limit(1);
      if (!target) {
        throw notFound(
          "Nie ma użytkownika z tym adresem email. Najpierw zaproś tę osobę do instancji.",
        );
      }
      await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(budgetMembers)
          .values({ budgetId: budget.id, userId: target.id, role: input.role })
          .onConflictDoNothing()
          .returning({ userId: budgetMembers.userId });
        if (inserted.length === 0) throw conflict("Ta osoba ma już dostęp do budżetu");
        await audit(tx, {
          budgetId: budget.id,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "member.add",
          entityType: "member",
          entityId: target.id,
          data: { role: input.role },
        });
      });
      reply.status(201);
      return listMembers(budget.id);
    },
  );

  app.patch<MemberParams>(
    "/api/budgets/:budgetId/members/:userId",
    { preHandler: owner },
    async (request) => {
      const input = updateMemberSchema.parse(request.body);
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budget = request.budget!;
      const targetId = request.params.userId;
      await db.transaction(async (tx) => {
        const owners = await lockAndCountOwners(tx, budget.id);
        const [current] = await tx
          .select({ role: budgetMembers.role })
          .from(budgetMembers)
          .where(and(eq(budgetMembers.budgetId, budget.id), eq(budgetMembers.userId, targetId)));
        if (!current) throw notFound("Ta osoba nie ma dostępu do budżetu");
        if (current.role === "owner" && input.role !== "owner" && owners <= 1) {
          throw badRequest("Budżet musi mieć co najmniej jednego właściciela", "last_owner");
        }
        await tx
          .update(budgetMembers)
          .set({ role: input.role })
          .where(and(eq(budgetMembers.budgetId, budget.id), eq(budgetMembers.userId, targetId)));
        await audit(tx, {
          budgetId: budget.id,
          // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
          userId: request.user!.id,
          action: "member.update",
          entityType: "member",
          entityId: targetId,
          data: { from: current.role, to: input.role },
        });
      });
      return listMembers(budget.id);
    },
  );

  /** Owners can remove anyone; any member can remove themselves (leave the budget). */
  app.delete<MemberParams>(
    "/api/budgets/:budgetId/members/:userId",
    { preHandler: viewer },
    async (request, reply) => {
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budget = request.budget!;
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const actorId = request.user!.id;
      const targetId = request.params.userId;
      if (targetId !== actorId && budget.role !== ("owner" satisfies BudgetRole)) {
        throw forbidden("Tylko właściciel budżetu może usuwać inne osoby");
      }
      await db.transaction(async (tx) => {
        const owners = await lockAndCountOwners(tx, budget.id);
        const [current] = await tx
          .select({ role: budgetMembers.role })
          .from(budgetMembers)
          .where(and(eq(budgetMembers.budgetId, budget.id), eq(budgetMembers.userId, targetId)));
        if (!current) throw notFound("Ta osoba nie ma dostępu do budżetu");
        if (current.role === "owner" && owners <= 1) {
          throw badRequest(
            "Nie można usunąć ostatniego właściciela. Przekaż komuś rolę właściciela albo usuń budżet.",
            "last_owner",
          );
        }
        await tx
          .delete(budgetMembers)
          .where(and(eq(budgetMembers.budgetId, budget.id), eq(budgetMembers.userId, targetId)));
        await audit(tx, {
          budgetId: budget.id,
          userId: actorId,
          action: targetId === actorId ? "member.leave" : "member.remove",
          entityType: "member",
          entityId: targetId,
        });
      });
      return reply.status(204).send();
    },
  );
}
