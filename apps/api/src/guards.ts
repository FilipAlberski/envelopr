import { type BudgetRole, hasBudgetRole } from "@envelopr/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import type { SessionUser } from "./auth/auth.ts";
import type { AppDeps, BudgetContext } from "./context.ts";
import { budgetMembers, budgets } from "./db/schema.ts";
import { forbidden, notFound, unauthorized } from "./lib/errors.ts";
import { authHeaders } from "./lib/http.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createGuards({ auth, db }: AppDeps) {
  async function loadUser(request: FastifyRequest): Promise<SessionUser | null> {
    const result = await auth.api.getSession({ headers: authHeaders(request) });
    return result?.user ?? null;
  }

  const requireUser: preHandlerAsyncHookHandler = async (request) => {
    request.user = await loadUser(request);
    if (!request.user) throw unauthorized();
  };

  const requireInstanceAdmin: preHandlerAsyncHookHandler = async (request) => {
    if (!request.user) request.user = await loadUser(request);
    if (!request.user) throw unauthorized();
    if (!request.user.isInstanceAdmin) throw forbidden("Tylko administrator instancji");
  };

  /**
   * Loads the budget from the :budgetId route param and checks the user's role.
   * Non-members get 404 so budget ids can't be probed.
   */
  function requireBudgetRole(minRole: BudgetRole): preHandlerAsyncHookHandler {
    return async (request) => {
      if (!request.user) request.user = await loadUser(request);
      if (!request.user) throw unauthorized();
      const params = request.params as Record<string, string | undefined>;
      const { budgetId } = params;
      if (!budgetId || !UUID_RE.test(budgetId)) throw notFound("Nie znaleziono budżetu");
      // Other entity ids in the URL are UUIDs too (user ids are not) — reject garbage early.
      for (const [key, value] of Object.entries(params)) {
        if (key !== "userId" && key.endsWith("Id") && !UUID_RE.test(value ?? "")) {
          throw notFound();
        }
      }

      const [row] = await db
        .select({
          id: budgets.id,
          name: budgets.name,
          currency: budgets.currency,
          role: budgetMembers.role,
        })
        .from(budgets)
        .innerJoin(budgetMembers, eq(budgetMembers.budgetId, budgets.id))
        .where(and(eq(budgets.id, budgetId), eq(budgetMembers.userId, request.user.id)))
        .limit(1);

      if (!row) throw notFound("Nie znaleziono budżetu");
      if (!hasBudgetRole(row.role, minRole)) {
        throw forbidden(
          minRole === "owner"
            ? "Tylko właściciel budżetu może to zrobić"
            : "Masz dostęp tylko do odczytu",
        );
      }
      request.budget = row satisfies BudgetContext;
    };
  }

  return { loadUser, requireUser, requireInstanceAdmin, requireBudgetRole };
}

export type Guards = ReturnType<typeof createGuards>;
