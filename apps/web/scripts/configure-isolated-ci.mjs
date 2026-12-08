import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { disposableLocalDeployment } from "../e2e/target-guard.mjs";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const local = Object.fromEntries(readFileSync(new URL("../.env.local", import.meta.url), "utf8")
  .split(/\r?\n/).filter(line => line && !line.startsWith("#") && line.includes("="))
  .map(line => { const i = line.indexOf("="); return [line.slice(0, i), line.slice(i + 1).trim()]; }));
const deployment = disposableLocalDeployment(local.CONVEX_DEPLOYMENT, process.env);
const origin = new URL(local.NEXT_PUBLIC_CONVEX_URL || "http://invalid");
if (process.env.GITHUB_ACTIONS !== "true" || process.env.CONVEX_AGENT_MODE !== "anonymous" ||
    process.env.E2E_ISOLATED_BACKEND !== "1" || process.env.MARKETPLACE_ENV !== "development" ||
    process.env.VERCEL || process.env.CONVEX_DEPLOY_KEY || process.env.CONVEX_DEPLOYMENT ||
    process.env.CONVEX_SELF_HOSTED_URL || process.env.CONVEX_SELF_HOSTED_ADMIN_KEY ||
    process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL ||
    !deployment?.startsWith("anonymous:anonymous-") ||
    origin.origin !== "http://127.0.0.1:3210" || origin.pathname !== "/" ||
    origin.search || origin.hash || origin.username || origin.password) {
  throw new Error("CI may configure only an anonymous loopback Convex backend");
}
const publishable = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
if (!publishable?.startsWith("pk_test_")) throw new Error("Development Clerk publishable key required");
const issuer = Buffer.from(publishable.slice("pk_test_".length), "base64").toString("utf8").replace(/\$$/, "");
if (!/^[-a-z0-9.]+\.accounts\.dev$/.test(issuer)) throw new Error("Unexpected development Clerk issuer");

const childEnv = { ...process.env };
for (const key of ["CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT", "CONVEX_SELF_HOSTED_URL",
  "CONVEX_SELF_HOSTED_ADMIN_KEY", "CONVEX_URL", "NEXT_PUBLIC_CONVEX_URL",
  "CLERK_SECRET_KEY", "E2E_FIXTURE_MANIFEST_B64", "E2E_CREDENTIALS_B64"])
  delete childEnv[key];
for (const [name, value] of [
  ["CLERK_JWT_ISSUER_DOMAIN", `https://${issuer}`],
  ["APP_URL", "http://localhost:3105"],
  ["ADMIN_PORTAL_URL", "http://localhost:3002"],
  ["OFFERS_ENABLED", "true"],
]) {
  const result = spawnSync("pnpm", ["exec", "convex", "env", "set", name, value],
    { cwd, env: childEnv, encoding: "utf8", timeout: 45_000, maxBuffer: 1024 * 1024 });
  if (result.status !== 0) throw new Error(`Could not set ${name} on anonymous local backend`);
}
console.log("Configured anonymous local backend for isolated development browser checks");
