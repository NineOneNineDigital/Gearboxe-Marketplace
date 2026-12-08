import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { disposableLocalDeployment } from "../e2e/target-guard.mjs";

const require = createRequire(import.meta.url);
const { Webhook } = require("svix");
const cwd = fileURLToPath(new URL("..", import.meta.url));
const local = Object.fromEntries(readFileSync(new URL("../.env.local", import.meta.url), "utf8")
  .split(/\r?\n/).filter(line => line && !line.startsWith("#") && line.includes("="))
  .map(line => { const i = line.indexOf("="); return [line.slice(0, i), line.slice(i + 1).trim()]; }));
const deployment = disposableLocalDeployment(local.CONVEX_DEPLOYMENT, process.env);
const site = new URL(process.env.E2E_CONVEX_SITE_URL || "http://invalid");
if (process.env.E2E_ISOLATED_BACKEND !== "1" || process.env.MARKETPLACE_ENV !== "development" ||
    process.env.VERCEL || process.env.CONVEX_DEPLOY_KEY || process.env.CONVEX_DEPLOYMENT ||
    process.env.CONVEX_SELF_HOSTED_URL || process.env.CONVEX_SELF_HOSTED_ADMIN_KEY ||
    !deployment || local.NEXT_PUBLIC_CONVEX_URL !== "http://127.0.0.1:3210" ||
    site.origin !== "http://127.0.0.1:3211" || site.pathname !== "/" || site.search || site.hash) {
  throw new Error("Signed webhook check requires a disposable loopback Convex backend");
}
const childEnv = { ...process.env };
for (const key of ["CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT", "CONVEX_SELF_HOSTED_URL",
  "CONVEX_SELF_HOSTED_ADMIN_KEY", "CONVEX_URL", "NEXT_PUBLIC_CONVEX_URL", "CLERK_SECRET_KEY",
  "E2E_CREDENTIALS_FILE"]) delete childEnv[key];
const secret = `whsec_${randomBytes(32).toString("base64")}`;
const setSecret = spawnSync("pnpm", ["exec", "convex", "env", "set", "CLERK_WEBHOOK_SECRET"],
  { cwd, env: childEnv, input: secret, encoding: "utf8", timeout: 45_000, maxBuffer: 1024 * 1024 });
if (setSecret.status !== 0) throw new Error("Could not configure local synthetic webhook secret");
const signer = new Webhook(secret);
const externalId = `user_gbx_webhook_${randomUUID().replaceAll("-", "")}`;
const emailId = `idn_${randomUUID().replaceAll("-", "")}`;
const email = `gbx-webhook-${randomUUID().slice(0, 12)}@example.com`;

function users() {
  const result = spawnSync("pnpm", ["exec", "convex", "data", "users", "--limit", "50", "--format", "jsonArray"],
    { cwd, env: childEnv, encoding: "utf8", timeout: 45_000, maxBuffer: 1024 * 1024 });
  if (result.status !== 0) throw new Error("Could not inspect local synthetic webhook user");
  return result.stdout.trim() ? JSON.parse(result.stdout) : [];
}
function signedEvent(type, data, valid = true) {
  const payload = JSON.stringify({ type, data });
  const id = `msg_${randomUUID()}`;
  const timestamp = new Date();
  const signature = valid ? signer.sign(id, timestamp, payload) : "v1,invalid";
  return { payload, headers: {
    "Content-Type": "application/json", "svix-id": id,
    "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)), "svix-signature": signature,
  } };
}
async function deliver(event) {
  const response = await fetch(`${site.origin}/clerk-users-webhook`, { method: "POST", signal: AbortSignal.timeout(20_000), headers: {
    ...event.headers,
  }, body: event.payload });
  return response.status;
}
const created = { id: externalId, first_name: "Synthetic", last_name: "Webhook",
  primary_email_address_id: emailId, email_addresses: [{ id: emailId, email_address: email,
    verification: { status: "verified" } }], phone_numbers: [] };
assert.equal(await deliver(signedEvent("user.created", created, false)), 400);
assert.equal(users().filter(row => row.externalId === externalId).length, 0);
const createEvent = signedEvent("user.created", created);
assert.equal(await deliver(createEvent), 200);
assert.equal(await deliver(createEvent), 200);
let matching = users().filter(row => row.externalId === externalId);
assert.equal(matching.length, 1);
assert.equal(matching[0].emailVerified, true);
assert.equal(await deliver(signedEvent("user.updated", { ...created, first_name: "Updated" })), 200);
matching = users().filter(row => row.externalId === externalId);
assert.equal(matching.length, 1);
assert.equal(matching[0].name, "Updated Webhook");
assert.equal(await deliver(signedEvent("user.deleted", { id: externalId })), 200);
assert.equal(await deliver(signedEvent("user.updated", created)), 200);
matching = users().filter(row => row.externalId === externalId);
assert.equal(matching.length, 1);
assert.ok(matching[0].deletedAt);
assert.equal(matching[0].email, "");
console.log("Signed synthetic Clerk webhook, redelivery, update, deletion and late-update checks passed locally");
