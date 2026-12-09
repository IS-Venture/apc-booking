import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "."), "server-only": path.resolve(import.meta.dirname, "tests/stub-server-only.ts") } },
  test: { include: ["tests/unit/**/*.test.ts"], environment: "node", env: { STUDIO_TIMEZONE: "America/Mexico_City", ANTHROPIC_API_KEY: "" } },
});
