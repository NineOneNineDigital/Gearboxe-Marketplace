import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { disposableLocalDeployment } from "../e2e/target-guard.mjs";

const require = createRequire(import.meta.url);
const { createClerkClient } = require("@clerk/backend");
process.umask(0o077);

function localDeployment() {
  const lines = readFileSync(new URL("../.env.local", import.meta.url), "utf8").split(/\r?\n/);
  const env = Object.fromEntries(lines.filter(line => line && !line.startsWith("#") && line.includes("="))
    .map(line => { const i = line.indexOf("="); return [line.slice(0, i), line.slice(i + 1).trim().replace(/^['"]|['"]$/g, "")]; }));
  const url = new URL(env.NEXT_PUBLIC_CONVEX_URL || "");
  const deployment = disposableLocalDeployment(env.CONVEX_DEPLOYMENT, process.env);
  if (!deployment ||
      url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    throw new Error("A disposable loopback Convex deployment is required");
  }
  return deployment;
}

if (process.env.E2E_ISOLATED_BACKEND !== "1" || process.env.MARKETPLACE_ENV !== "development" ||
    process.env.VERCEL || !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_")) {
  throw new Error("Explicit local development mode and a development Clerk secret are required");
}
const deployment = localDeployment();
const manifestPath = process.env.E2E_FIXTURE_MANIFEST;
if (!manifestPath) throw new Error("E2E_FIXTURE_MANIFEST is required");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
if (manifest.environment !== "development" || !/^[a-f0-9]{24}$/.test(manifest.runId) ||
    !Array.isArray(manifest.users) || !manifest.users.length || manifest.users.length > 5) {
  throw new Error("A tagged development fixture manifest is required");
}

const allowedRoles = new Set(["seller", "buyer-a", "buyer-b", "unrelated", "moderator"]);
const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const rows = [];
const roles = new Set();
for (const fixture of manifest.users) {
  if (!allowedRoles.has(fixture.role) || roles.has(fixture.role) || !fixture.clerkUserId || !fixture.email) {
    throw new Error("Fixture roles must be unique, tagged and recognized");
  }
  roles.add(fixture.role);
  const account = await clerk.users.getUser(fixture.clerkUserId);
  if (account.privateMetadata?.purpose !== "marketplace-mvp-acceptance" ||
      account.privateMetadata?.fixtureRole !== fixture.role ||
      account.privateMetadata?.runId !== (fixture.fixtureRunId || manifest.runId) ||
      account.primaryEmailAddress?.emailAddress !== fixture.email ||
      account.primaryEmailAddress?.verification?.status !== "verified" ||
      (fixture.role === "buyer-a" && account.primaryPhoneNumber)) {
    throw new Error("Development Clerk fixture tag or verified email mismatch");
  }
  rows.push({
    externalId: account.id,
    email: fixture.email,
    name: `Gearboxe Test ${fixture.role}`,
    role: fixture.role === "moderator" ? "admin" : "user",
    emailVerified: true,
    phoneVerified: account.primaryPhoneNumber?.verification?.status === "verified",
    createdAt: Date.now(),
  });
}
if (!roles.has("seller")) throw new Error("A tagged seller is required");

const directory = mkdtempSync(join(tmpdir(), "gearboxe-local-users-"));
try {
  const file = join(directory, "users.json");
  writeFileSync(file, JSON.stringify(rows), { mode: 0o600 });
  // Convex's explicit deployment flags do not select beta local deployments.
  // Use the validated .env.local in this checkout, clearing inherited cloud
  // overrides before invoking the CLI from the web package directory.
  const childEnv = { ...process.env };
  for (const key of ["CONVEX_DEPLOYMENT", "CONVEX_DEPLOY_KEY", "CONVEX_SELF_HOSTED_URL",
    "CONVEX_SELF_HOSTED_ADMIN_KEY", "CONVEX_URL", "NEXT_PUBLIC_CONVEX_URL",
    "CLERK_SECRET_KEY", "E2E_CREDENTIALS_FILE"]) delete childEnv[key];
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const existing = spawnSync("pnpm", ["exec", "convex", "data", "users", "--limit", "1", "--format", "jsonArray"], {
    cwd, env: childEnv, encoding: "utf8", timeout: 45_000, maxBuffer: 1024 * 1024,
  });
  if (existing.status !== 0) throw new Error("Could not verify the disposable local users table");
  const currentUsers = existing.stdout.trim() ? JSON.parse(existing.stdout) : [];
  if (!Array.isArray(currentUsers) || currentUsers.length !== 0) {
    throw new Error("A fresh disposable local users table is required");
  }
  const result = spawnSync("pnpm", ["exec", "convex", "import", "--table", "users", "--append", file], {
    cwd, env: childEnv, encoding: "utf8", timeout: 120_000, maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0) throw new Error("Isolated local user import failed");
  console.log(`Prepared ${rows.length} tagged users in disposable local Convex ${deployment}`);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
