import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "."), "server-only": path.resolve(import.meta.dirname, "tests/stub-server-only.ts") } },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    globalSetup: ["tests/integration/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      STUDIO_TIMEZONE: "America/Mexico_City",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://apc:apc@localhost:5432/apc_test",
      APP_URL: "http://localhost:3000",
      AUTH_SECRET: "test-secret-0123456789abcdef0123456789",
      // tests never call real providers: every integration runs in mock mode
      STRIPE_SECRET_KEY: "", ZERNIO_API_KEY: "", ANTHROPIC_API_KEY: "", RESEND_API_KEY: "", SUPABASE_URL: "",
    },
  },
});
