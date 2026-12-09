/* Applies db/migrations/*.sql in order and records them in schema_migrations.
   Usage: pnpm db:migrate            (apply pending)
          pnpm db:migrate --reset    (drop everything first; local databases only) */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { loadEnv } from "./env";

loadEnv();

export async function migrate(url: string, opts: { reset?: boolean; quiet?: boolean } = {}) {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    if (opts.reset) {
      const host = new URL(url).hostname;
      if (!["localhost", "127.0.0.1"].includes(host) && !process.argv.includes("--force")) {
        throw new Error(`Refusing to reset non-local database ${host}. Pass --force if you really mean it.`);
      }
      await sql.unsafe(`drop schema if exists public cascade; drop schema if exists app cascade; create schema public;`);
    }
    await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
    const dir = path.join(process.cwd(), "db", "migrations");
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const done = new Set((await sql<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      const body = readFileSync(path.join(dir, file), "utf8");
      await sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into schema_migrations (name) values (${file})`;
      });
      if (!opts.quiet) console.log(`applied ${file}`);
    }
    // schema_migrations itself must not be readable through any API role
    await sql.unsafe(`alter table schema_migrations enable row level security`);
  } finally {
    await sql.end();
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  migrate(url, { reset: process.argv.includes("--reset") })
    .then(() => console.log("migrations up to date"))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
