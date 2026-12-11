import { eq } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Executor } from "../db";
import { audit } from "../audit";
import { ENTITIES, type EntityKey } from "./entities";

type AnyTable = PgTable & { id: never };

/** Insert (no id) or update one row of an Ajustes table, with the audit row when the table is audited. Returns the id. */
export async function saveEntityRow(ex: Executor, staffId: string, key: EntityKey, id: string | null, row: Record<string, unknown>): Promise<string> {
  const def = ENTITIES[key];
  const table = def.table as unknown as AnyTable & Record<string, unknown>;
  const idCol = (table as unknown as { id: never }).id;
  const audited = (def as { audit?: boolean }).audit;
  if (id) {
    const [before] = await ex.select().from(table).where(eq(idCol, id as never));
    if (!before) throw new Error("Registro no encontrado");
    const updated = await ex.update(table).set(row as never).where(eq(idCol, id as never)).returning();
    if (!updated.length) throw new Error("Tu rol no tiene permiso para hacer este cambio.");
    if (audited) await audit(ex, staffId, "update", key, id, before, row);
    return id;
  }
  const [created] = await ex.insert(table).values(row as never).returning();
  const newId = (created as { id: string }).id;
  if (audited) await audit(ex, staffId, "create", key, newId, null, row);
  return newId;
}
