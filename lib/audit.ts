import type { Executor } from "./db";
import { auditLog } from "@/db/schema";

export async function audit(ex: Executor, staffId: string | null, action: string, entity: string, entityId: string | null, before?: unknown, after?: unknown) {
  await ex.insert(auditLog).values({ staffUserId: staffId, action, entity, entityId, before: before ?? null, after: after ?? null });
}
