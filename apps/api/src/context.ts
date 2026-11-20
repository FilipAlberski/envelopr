import type { BudgetRole } from "@envelopr/shared";
import type { Auth, SessionUser } from "./auth/auth.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db/index.ts";

export interface AppDeps {
  config: Config;
  db: Db;
  auth: Auth;
}

export interface BudgetContext {
  id: string;
  name: string;
  currency: string;
  role: BudgetRole;
}

declare module "fastify" {
  interface FastifyRequest {
    /** Set by the requireUser pre-handler. */
    user: SessionUser | null;
    /** Set by the requireBudgetRole pre-handler. */
    budget: BudgetContext | null;
  }
}
