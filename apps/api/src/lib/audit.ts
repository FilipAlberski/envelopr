import type { DbOrTx } from "../db/index.ts";
import { auditLog } from "../db/schema.ts";

export interface AuditEntry {
  budgetId?: string | null;
  userId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  data?: Record<string, unknown>;
}

export async function audit(db: DbOrTx, entry: AuditEntry) {
  await db.insert(auditLog).values({
    budgetId: entry.budgetId ?? null,
    userId: entry.userId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    data: entry.data,
  });
}
