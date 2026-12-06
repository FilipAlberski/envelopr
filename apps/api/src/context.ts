import type { BudgetRole } from "@envelopr/shared";
import type { Auth, SessionUser } from "./auth/auth.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db/index.ts";
import type { ImageReader, ModelSessionFactory } from "./services/assistant/providers.ts";

export interface AppDeps {
  config: Config;
  db: Db;
  auth: Auth;
  /** Today's date ("YYYY-MM-DD") in the server's calendar; injectable for tests. */
  today?: () => string;
  /** Talks to the AI provider; replaced by a scripted model in tests. */
  assistantModel?: ModelSessionFactory;
  /** Reads photos (receipts); replaced in tests. */
  assistantImageReader?: ImageReader;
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
