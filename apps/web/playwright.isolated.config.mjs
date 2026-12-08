import { defineConfig } from "@playwright/test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { browserTarget, disposableLocalDeployment } from "./e2e/target-guard.mjs";

process.umask(0o077);
const target = browserTarget(process.env);
const local = Object.fromEntries(readFileSync(new URL("./.env.local", import.meta.url), "utf8")
  .split(/\r?\n/).filter(line => line && !line.startsWith("#") && line.includes("="))
  .map(line => { const i = line.indexOf("="); return [line.slice(0, i), line.slice(i + 1).trim().replace(/^['"]|['"]$/g, "")]; }));
const convex = new URL(local.NEXT_PUBLIC_CONVEX_URL || "");
const site = new URL(process.env.E2E_CONVEX_SITE_URL || "");
const frontend = new URL(target.baseURL);
const deployment = disposableLocalDeployment(local.CONVEX_DEPLOYMENT, process.env);
if (process.env.E2E_ISOLATED_BACKEND !== "1" || process.env.MARKETPLACE_ENV !== "development" ||
    process.env.VERCEL || target.kind !== "local" ||
    frontend.hostname !== "localhost" || !frontend.port || Number(frontend.port) < 1024 ||
    !deployment ||
    convex.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(convex.hostname) ||
    convex.pathname !== "/" || convex.search || convex.hash ||
    process.env.E2E_CONVEX_URL !== convex.origin ||
    site.protocol !== "http:" || site.hostname !== convex.hostname || site.pathname !== "/" ||
    site.search || site.hash || site.username || site.password ||
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_") ||
    !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_")) {
  throw new Error("Isolated browser checks require explicit local Convex and development Clerk targets");
}
const credentialsPath = process.env.E2E_CREDENTIALS_FILE;
if (!credentialsPath || statSync(credentialsPath).mode & 0o077) {
  throw new Error("Private fixture credentials (mode 0600) are required");
}
if (process.env.E2E_BROWSER_CHANNEL && process.env.E2E_BROWSER_CHANNEL !== "chrome") {
  throw new Error("E2E_BROWSER_CHANNEL may only be chrome when overriding bundled Chromium");
}
const safeReportDir = process.env.E2E_SAFE_REPORT_DIR || mkdtempSync(join(tmpdir(), "gearboxe-safe-e2e-report-"));

export default defineConfig({
  testDir: "./e2e/isolated",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: process.env.GITHUB_ACTIONS === "true"
    ? [[fileURLToPath(new URL("./e2e/isolated/safe-reporter.mjs", import.meta.url)), { outputDir: safeReportDir }]]
    : [["line"], [fileURLToPath(new URL("./e2e/isolated/safe-reporter.mjs", import.meta.url)),
      { outputDir: safeReportDir }]],
  outputDir: mkdtempSync(join(tmpdir(), "gearboxe-isolated-e2e-")),
  webServer: [{
    command: `pnpm exec next dev -p ${frontend.port} -H localhost`,
    cwd: fileURLToPath(new URL(".", import.meta.url)),
    url: target.baseURL,
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      ...process.env,
      MARKETPLACE_ENV: "development",
      NEXT_PUBLIC_CONVEX_URL: convex.origin,
      NEXT_PUBLIC_CONVEX_SITE_URL: site.origin,
      NEXT_PUBLIC_APP_URL: target.baseURL,
      NEXT_PUBLIC_POPUP_PAYMENTS_ENABLED: "false",
      NEXT_PUBLIC_OFFERS_ENABLED: process.env.E2E_ISOLATED_OFFERS === "true" ? "true" : "false",
    },
  }, {
    command: "pnpm exec next dev -p 3002 -H localhost",
    cwd: fileURLToPath(new URL("../admin/", import.meta.url)),
    url: "http://localhost:3002/sign-in",
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      ...process.env,
      NEXT_PUBLIC_CONVEX_URL: convex.origin,
      NEXT_PUBLIC_CONVEX_SITE_URL: site.origin,
      NEXT_PUBLIC_APP_URL: target.baseURL,
    },
  }],
  use: {
    baseURL: target.baseURL,
    browserName: "chromium",
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
    screenshot: "off",
    trace: "off",
    video: "off",
  },
});
