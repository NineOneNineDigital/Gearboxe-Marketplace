import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Webhook } from "svix";

registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
    for (const suffix of [".ts", ".js"]) {
      const candidate = new URL(`${specifier}${suffix}`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
  }
  return nextResolve(specifier, context);
} });

const { default: http } = await import("../convex/http.ts");
const users = await import("../convex/users.ts");
const endpoint = http.lookup("/clerk-users-webhook", "POST")?.[0];
assert.ok(endpoint, "Clerk webhook route must exist");

function fixture() {
  const user = { _id: "owner", externalId: "user_test", name: "Seller", email: "seller@example.test",
    emailVerified: true, phoneVerified: false, role: "user", createdAt: 1 };
  const jobs = [];
  const db = {
    query: table => {
      assert.equal(table, "users");
      return { withIndex: (_name, filter) => {
        const condition = { eq: (_field, value) => ({ value }) };
        const { value } = filter(condition);
        return { unique: async () => value === user.externalId ? user : null };
      } };
    },
    patch: async (_id, fields) => Object.assign(user, fields),
  };
  const mutationCtx = { db, scheduler: { runAfter: async (...args) => jobs.push(args) } };
  let mutations = 0;
  const ctx = { runMutation: async (_reference, args) => {
    mutations++;
    return users.deleteFromClerk._handler(mutationCtx, args);
  } };
  return { ctx, user, jobs, get mutations() { return mutations; } };
}

function signedRequest(secret, payload, messageId = "msg_delete_1") {
  const body = JSON.stringify(payload);
  const timestamp = new Date();
  const signature = new Webhook(secret).sign(messageId, timestamp, body);
  return new Request("https://test.convex.site/clerk-users-webhook", { method: "POST", body,
    headers: { "svix-id": messageId, "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "svix-signature": signature } });
}

test("signed Clerk deletion redelivery preserves one tombstone and rejects a forged callback", async t => {
  const previous = process.env.CLERK_WEBHOOK_SECRET;
  const secret = `whsec_${Buffer.from("signed-delete-fixture-secret").toString("base64")}`;
  process.env.CLERK_WEBHOOK_SECRET = secret;
  t.after(() => { if (previous === undefined) delete process.env.CLERK_WEBHOOK_SECRET;
    else process.env.CLERK_WEBHOOK_SECRET = previous; });
  const f = fixture();
  const payload = { type: "user.deleted", data: { id: "user_test" } };

  const forged = signedRequest(secret, payload);
  forged.headers.set("svix-signature", "v1,invalid");
  assert.equal((await endpoint._handler(f.ctx, forged)).status, 400);
  assert.equal(f.mutations, 0);
  assert.equal(f.user.deletedAt, undefined);

  const delivery = signedRequest(secret, payload);
  assert.equal((await endpoint._handler(f.ctx, delivery.clone())).status, 200);
  const deletedAt = f.user.deletedAt;
  assert.ok(deletedAt);
  assert.equal(f.user.email, "");
  assert.equal(f.jobs.length, 1);

  assert.equal((await endpoint._handler(f.ctx, delivery.clone())).status, 200);
  assert.equal(f.user.deletedAt, deletedAt);
  assert.equal(f.jobs.length, 2);
  assert.equal(f.mutations, 2);
});
