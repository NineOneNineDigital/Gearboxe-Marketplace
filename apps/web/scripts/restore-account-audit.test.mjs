import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
    for (const suffix of [".ts", ".js"]) {
      const candidate = new URL(`${specifier}${suffix}`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
  }
  return nextResolve(specifier, context);
} });

const users = await import("../convex/users.ts");
const visibility = await import("../convex/lib/vehicleVisibility.ts");
const instance = "ins_Test123";
const rows = [
  { _id: "one", externalId: "user_one" },
  { _id: "two", externalId: "user_two" },
  { _id: "three", externalId: "user_three", deletedAt: 10 },
];

function fixture() {
  const ctx = {
    db: { query: () => ({ paginate: async ({ cursor, numItems }) => {
      const start = cursor === null ? 0 : Number(cursor);
      const page = rows.slice(start, start + numItems);
      return { page, isDone: start + numItems >= rows.length, continueCursor: String(start + page.length) };
    } }) },
  };
  ctx.runQuery = async (_reference, args) => users.restoredAccountAuditPage._handler(ctx, args);
  return ctx;
}

async function withClerk(t, responder, run) {
  const oldFetch = globalThis.fetch;
  const oldSecret = process.env.CLERK_SECRET_KEY;
  process.env.CLERK_SECRET_KEY = "sk_test_restore_fixture";
  globalThis.fetch = responder;
  t.after(() => { globalThis.fetch = oldFetch; if (oldSecret === undefined) delete process.env.CLERK_SECRET_KEY;
    else process.env.CLERK_SECRET_KEY = oldSecret; });
  return run();
}

test("restore audit paginates every row without exposing profiles", async () => {
  const first = await users.restoredAccountAuditPage._handler(fixture(), { paginationOpts: { cursor: null, numItems: 2 } });
  assert.deepEqual(first.page, [
    { userId: "one", clerkUserId: "user_one", tombstoned: false },
    { userId: "two", clerkUserId: "user_two", tombstoned: false },
  ]);
  assert.equal(first.isDone, false);
  const second = await users.restoredAccountAuditPage._handler(fixture(), { paginationOpts: { cursor: first.continueCursor, numItems: 2 } });
  assert.deepEqual(second.page, [{ userId: "three", clerkUserId: "user_three", tombstoned: true }]);
  assert.equal(second.isDone, true);
  await assert.rejects(users.restoredAccountAuditPage._handler(fixture(), { paginationOpts: { cursor: null, numItems: 0 } }), /Invalid page size/);
});

test("restore audit reports verified missing users and existing tombstones", async t => {
  const called = [];
  await withClerk(t, async url => {
    called.push(url);
    if (url.endsWith("/instance")) return Response.json({ id: instance });
    if (url.endsWith("/user_one")) return Response.json({ id: "user_one" });
    return Response.json({ errors: [{ code: "resource_not_found" }] }, { status: 404 });
  }, async () => {
    const result = await users.auditRestoredAccounts._handler(fixture(), { expectedClerkInstanceId: instance,
      paginationOpts: { cursor: null, numItems: 10 } });
    assert.deepEqual(result, { present: 1, missing: [{ userId: "two", clerkUserId: "user_two" }],
      tombstoned: [{ userId: "three", clerkUserId: "user_three" }],
      scanned: 3, isDone: true, continueCursor: "3" });
  });
  assert.equal(called.some(url => url.endsWith("/user_three")), false);
});

test("restore audit fails closed on wrong instance, ambiguous 404, rate limit, and mismatched identity", async t => {
  for (const [name, responder, error] of [
    ["wrong instance", url => Response.json({ id: url.endsWith("/instance") ? "ins_Other" : "user_one" }), /instance does not match/],
    ["ambiguous 404", url => url.endsWith("/instance") ? Response.json({ id: instance }) : Response.json({}, { status: 404 }), /lookup failed \(404\)/],
    ["rate limit", url => url.endsWith("/instance") ? Response.json({ id: instance }) : new Response(null, { status: 429 }), /lookup failed \(429\)/],
    ["wrong user", url => Response.json({ id: url.endsWith("/instance") ? instance : "user_other" }), /identity mismatch/],
  ]) {
    await t.test(name, async st => withClerk(st, async url => responder(url), async () => {
      await assert.rejects(users.auditRestoredAccounts._handler(fixture(), { expectedClerkInstanceId: instance,
        paginationOpts: { cursor: null, numItems: 10 } }), error);
    }));
  }
});

test("replaying a confirmed post-snapshot deletion hides restored public inventory immediately", async t => {
  const restored = { _id: "seller", externalId: "user_deleted_after_snapshot", name: "Seller",
    email: "seller@example.test", emailVerified: true, phoneVerified: true, role: "user", createdAt: 1 };
  const vehicle = { _id: "vehicle", userId: restored._id, status: "active" };
  const scheduled = [];
  const ctx = {
    db: {
      get: async id => id === restored._id ? restored : null,
      patch: async (_id, fields) => Object.assign(restored, fields),
      query: () => ({
        paginate: async () => ({ page: [restored], isDone: true, continueCursor: "end" }),
        withIndex: () => ({ unique: async () => restored }),
      }),
    },
    scheduler: { runAfter: async (...args) => scheduled.push(args) },
  };
  ctx.runQuery = async (_reference, args) => users.restoredAccountAuditPage._handler(ctx, args);
  assert.equal(await visibility.isPublicVehicleFromActiveSeller(ctx, vehicle), true);
  await withClerk(t, async url => url.endsWith("/instance")
    ? Response.json({ id: instance })
    : Response.json({ errors: [{ code: "resource_not_found" }] }, { status: 404 }), async () => {
    const report = await users.auditRestoredAccounts._handler(ctx, { expectedClerkInstanceId: instance,
      paginationOpts: { cursor: null, numItems: 10 } });
    assert.deepEqual(report.missing, [{ userId: restored._id, clerkUserId: restored.externalId }]);
  });
  await users.deleteFromClerk._handler(ctx, { clerkUserId: restored.externalId });
  const firstDeletedAt = restored.deletedAt;
  assert.ok(firstDeletedAt);
  assert.equal(await visibility.isPublicVehicleFromActiveSeller(ctx, vehicle), false);
  await users.deleteFromClerk._handler(ctx, { clerkUserId: restored.externalId });
  assert.equal(restored.deletedAt, firstDeletedAt);
  assert.equal(scheduled.length, 2);
});
