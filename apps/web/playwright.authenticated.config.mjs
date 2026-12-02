import { defineConfig } from "@playwright/test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserTarget } from "./e2e/target-guard.mjs";

// Playwright writes a page snapshot on some failures even with media capture off.
// Keep those artifacts readable only by the local runner account.
process.umask(0o077);

const target = browserTarget(process.env);
if (target.kind !== "local" || target.baseURL !== "http://localhost:3000") {
  throw new Error("Authenticated fixture tests require the development frontend at localhost:3000");
}
if (process.env.E2E_BROWSER_CHANNEL && process.env.E2E_BROWSER_CHANNEL !== "chrome") {
  throw new Error("E2E_BROWSER_CHANNEL may only be chrome when overriding bundled Chromium");
}
const local = Object.fromEntries(readFileSync(new URL("./.env.local", import.meta.url), "utf8")
  .split(/\r?\n/).filter(line => line && !line.startsWith("#") && line.includes("="))
  .map(line => { const index = line.indexOf("="); return [line.slice(0, index), line.slice(index + 1).trim().replace(/^['"]|['"]$/g, "")]; }));
if (!local.CLERK_SECRET_KEY?.startsWith("sk_test_") ||
    !local.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_") ||
    !local.CONVEX_DEPLOYMENT?.startsWith("dev:") ||
    local.MARKETPLACE_ENV !== "development" ||
    !local.NEXT_PUBLIC_CONVEX_URL?.endsWith(".convex.cloud")) {
  throw new Error("Authenticated fixture tests require development Clerk and Convex providers");
}
for (const key of ["NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "CLERK_SECRET_KEY", "CONVEX_DEPLOYMENT", "NEXT_PUBLIC_CONVEX_URL", "MARKETPLACE_ENV"]) {
  if (process.env[key] && process.env[key] !== local[key]) {
    throw new Error(`Authenticated fixture test provider override is not allowed: ${key}`);
  }
}
const privateOutputDir = mkdtempSync(join(tmpdir(), "gearboxe-auth-e2e-"));

export default defineConfig({
  testDir: "./e2e/authenticated",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: "line",
  outputDir: privateOutputDir,
  use: {
    baseURL: target.baseURL,
    browserName: "chromium",
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
    screenshot: "off",
    trace: "off",
    video: "off",
  },
});
