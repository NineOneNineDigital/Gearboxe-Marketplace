import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { disposableLocalDeployment } from "../e2e/target-guard.mjs";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const local = Object.fromEntries(readFileSync(new URL("../.env.local", import.meta.url), "utf8")
  .split(/\r?\n/).filter(line => line && !line.startsWith("#") && line.includes("="))
  .map(line => { const i = line.indexOf("="); return [line.slice(0, i), line.slice(i + 1).trim()]; }));
if (process.env.GITHUB_ACTIONS !== "true" || process.env.CONVEX_AGENT_MODE !== "anonymous" ||
    process.env.MARKETPLACE_ENV !== "development" || process.env.E2E_ISOLATED_BACKEND !== "1" ||
    process.env.VERCEL || process.env.CONVEX_DEPLOY_KEY || process.env.CONVEX_DEPLOYMENT ||
    process.env.CONVEX_SELF_HOSTED_URL || process.env.CONVEX_SELF_HOSTED_ADMIN_KEY ||
    process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL ||
    process.env.CLERK_SECRET_KEY || process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
    !disposableLocalDeployment(local.CONVEX_DEPLOYMENT, process.env)?.startsWith("anonymous:") ||
    local.NEXT_PUBLIC_CONVEX_URL !== "http://127.0.0.1:3210") {
  throw new Error("Anonymous probe requires a secret-free disposable loopback backend in GitHub Actions");
}
const childEnv = { ...process.env };
for (const key of ["CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT", "CONVEX_SELF_HOSTED_URL",
  "CONVEX_SELF_HOSTED_ADMIN_KEY", "CONVEX_URL", "NEXT_PUBLIC_CONVEX_URL",
  "CLERK_SECRET_KEY", "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY"]) delete childEnv[key];

function cli(args) {
  const result = spawnSync("pnpm", ["exec", "convex", ...args], {
    cwd, env: childEnv, encoding: "utf8", timeout: args[0] === "import" ? 120_000 : 45_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`Anonymous local Convex ${args[0]} command failed`);
  return result.stdout.trim();
}
const phase = process.argv[2];
if (phase === "configure") {
  cli(["env", "set", "CLERK_JWT_ISSUER_DOMAIN", "https://ci-probe.accounts.dev"]);
  cli(["env", "set", "APP_URL", "http://localhost:3105"]);
  console.log("Configured anonymous local Convex probe backend");
} else if (phase === "verify") {
  const readRows = () => {
    const output = cli(["data", "discoveryCounters", "--limit", "2", "--format", "jsonArray"]);
    return output ? JSON.parse(output) : [];
  };
  assert.deepEqual(readRows(), [], "Anonymous probe requires an empty local counter table");
  const directory = mkdtempSync(join(tmpdir(), "gearboxe-anonymous-probe-"));
  const file = join(directory, "counters.json");
  try {
    writeFileSync(file, JSON.stringify([{ key: "ci-probe", next: 1 }]), { mode: 0o600 });
    cli(["import", "--table", "discoveryCounters", "--append", file]);
    const rows = readRows();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].key, "ci-probe");
    assert.equal(rows[0].next, 1);
    assert.ok(rows[0]._id && rows[0]._creationTime);
    writeFileSync(file, JSON.stringify([{ ...rows[0], next: 2 }]), { mode: 0o600 });
    cli(["import", "--table", "discoveryCounters", "--replace", "--yes", file]);
    const replaced = readRows();
    assert.equal(replaced.length, 1);
    assert.equal(replaced[0]._id, rows[0]._id);
    assert.equal(replaced[0]._creationTime, rows[0]._creationTime);
    assert.equal(replaced[0].next, 2);
    console.log("Anonymous local Convex bootstrap and ID-preserving import passed");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
} else {
  throw new Error("Anonymous local probe phase must be configure or verify");
}
