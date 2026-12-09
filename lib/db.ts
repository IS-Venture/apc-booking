import postgres from "postgres";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import * as schema from "@/db/schema";

type DB = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Executor = DB | Tx;

const g = globalThis as unknown as { __apcSql?: postgres.Sql; __apcDb?: DB };

function init() {
  if (!g.__apcSql) {
    g.__apcSql = postgres(process.env.DATABASE_URL ?? "", {
      max: Number(process.env.DATABASE_POOL_SIZE ?? 10),
      // Supabase's transaction pooler does not support prepared statements
      prepare: false,
      onnotice: () => {},
    });
    g.__apcDb = drizzle(g.__apcSql, { schema });
  }
  return g.__apcDb!;
}

/**
 * Service connection: bypasses RLS. Use only for public token pages,
 * webhooks, cron jobs and auth. Staff screens use asStaff().
 */
export const db: DB = new Proxy({} as DB, {
  get(_t, prop) {
    const real = init() as unknown as Record<string | symbol, unknown>;
    const v = real[prop];
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(real) : v;
  },
});

export function rawSql() {
  init();
  return g.__apcSql!;
}

/** Run queries as a staff user: row-level security applies inside fn. */
export async function asStaff<T>(staffId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.staff_id', ${staffId}, true)`);
    await tx.execute(sql`set local role app_staff`);
    return fn(tx);
  });
}

export function isUniqueViolation(e: unknown) {
  return pgCode(e) === "23505";
}
export function isOverlapViolation(e: unknown) {
  return pgCode(e) === "23P01";
}
export function isRlsViolation(e: unknown) {
  return pgCode(e) === "42501";
}
/** A CHECK constraint failed; with `name`, only that constraint. */
export function isCheckViolation(e: unknown, name?: string) {
  if (pgCode(e) !== "23514") return false;
  if (!name) return true;
  let cur: unknown = e;
  for (let i = 0; i < 4 && cur; i++) {
    if ((cur as { constraint_name?: string }).constraint_name === name) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}
function pgCode(e: unknown): string | undefined {
  let cur: unknown = e;
  for (let i = 0; i < 4 && cur; i++) {
    const c = (cur as { code?: string }).code;
    if (typeof c === "string" && /^[0-9A-Z]{5}$/.test(c)) return c;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}
