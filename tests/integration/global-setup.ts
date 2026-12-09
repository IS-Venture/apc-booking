import { execFileSync } from "node:child_process";
import { migrate } from "../../db/migrate";

// Fresh test database: all migrations + the demo seed (dates relative to today).
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://apc:apc@localhost:5432/apc_test";
  await migrate(url, { reset: true, quiet: true });
  execFileSync("npx", ["tsx", "db/seed.ts"], { env: { ...process.env, DATABASE_URL: url }, stdio: "ignore" });
}
