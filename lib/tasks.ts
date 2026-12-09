import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Executor } from "./db";
import { tasks } from "@/db/schema";

export type NewTask = { kind: string; title: string; link?: string | null; ownerType?: string | null; ownerId?: string | null; dueAt?: Date | null; assigneeId?: string | null; dedupeKey?: string | null };

/** Adds a to-do for the Today screen. A repeated dedupeKey is ignored (cron runs are safe to repeat). */
export async function addTask(ex: Executor, t: NewTask) {
  const [row] = await ex.insert(tasks).values({ ...t, dueAt: t.dueAt ?? new Date() }).onConflictDoNothing({ target: tasks.dedupeKey }).returning();
  return row ?? null;
}

export async function completeTask(ex: Executor, id: string) {
  await ex.update(tasks).set({ doneAt: new Date() }).where(and(eq(tasks.id, id), isNull(tasks.doneAt)));
}

/** Closes the open tasks of these kinds for one record, once what they asked for has happened. */
export async function completeTasksFor(ex: Executor, ownerType: string, ownerId: string, kinds: string[]) {
  await ex.update(tasks).set({ doneAt: new Date() })
    .where(and(eq(tasks.ownerType, ownerType), eq(tasks.ownerId, ownerId), inArray(tasks.kind, kinds), isNull(tasks.doneAt)));
}
