import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Test actual mutation imports with a synthetic release, never the published registry.
const registryUrl = new URL("../convex/lib/policyConsent.ts", import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
      for (const suffix of [".ts", ".js"]) {
        const candidate = new URL(`${specifier}${suffix}`, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== registryUrl) return loaded;
    let source = String(loaded.source);
    const replacements = [
      ["PUBLISHED_POLICY_PAIR: PublishedPolicyPair | null = null;",
        'PUBLISHED_POLICY_PAIR: PublishedPolicyPair | null = { termsVersion: "test-terms", privacyVersion: "test-privacy", termsEffectiveAt: 1, privacyEffectiveAt: 1, termsUrl: "/test-terms", privacyUrl: "/test-privacy" };'],
      ["SIGNUP_CONSENT_CUTOVER_AT: number | null = null;", "SIGNUP_CONSENT_CUTOVER_AT: number | null = 100;"],
    ];
    for (const [original, replacement] of replacements) {
      assert.equal(source.split(original).length, 2, `Expected exactly one policy registry anchor: ${original}`);
      source = source.replace(original, replacement);
    }
    return { ...loaded, source };
  },
});

const searches = await import("../convex/savedSearches.ts");
const offers = await import("../convex/offers.ts");
const users = await import("../convex/users.ts");
const { PUBLISHED_POLICY_PAIR, SIGNUP_CONSENT_CUTOVER_AT } = await import("../convex/lib/policyConsent.ts");
assert.equal(PUBLISHED_POLICY_PAIR.termsVersion, "test-terms");
assert.equal(SIGNUP_CONSENT_CUTOVER_AT, 100);

function fixture(t) {
  const now = 10_000;
  t.mock.method(Date, "now", () => now);
  let actor = "new", serial = 0;
  const previousOffersFlag = process.env.OFFERS_ENABLED;
  process.env.OFFERS_ENABLED = "true";
  t.after(() => {
    if (previousOffersFlag === undefined) delete process.env.OFFERS_ENABLED;
    else process.env.OFFERS_ENABLED = previousOffersFlag;
  });
  const tables = {
    users: [
      { _id: "old", externalId: "old", clerkCreatedAt: 99, role: "user", notificationPreferences: { emailEnabled: false } },
      { _id: "new", externalId: "new", clerkCreatedAt: 100, role: "user", notificationPreferences: { emailEnabled: false } },
      { _id: "seller", externalId: "seller", clerkCreatedAt: 100, role: "user", notificationPreferences: { emailEnabled: false } },
    ],
    policyAcceptances: [], savedSearches: [],
    vehicles: [
      { _id: "activeVehicle", userId: "seller", status: "active" },
      { _id: "reservedVehicle", userId: "seller", status: "reserved" },
    ],
    offerCycles: [
      { _id: "activeCycle", vehicleId: "activeVehicle" },
      { _id: "reservedCycle", vehicleId: "reservedVehicle", winner: "reservedThread" },
    ],
    offerThreads: [
      { _id: "openThread", vehicleId: "activeVehicle", cycleId: "activeCycle", buyerId: "new", sellerId: "seller", senderId: "new", status: "open", version: 1, proposalVersion: 1, expiresAt: now + 1000, conversationId: "conversation" },
      { _id: "reservedThread", vehicleId: "reservedVehicle", cycleId: "reservedCycle", buyerId: "new", sellerId: "seller", senderId: "new", status: "reserved", version: 1, proposalVersion: 1, conversationId: "conversation" },
    ],
  };
  const rows = name => tables[name] ??= [];
  const get = id => Object.values(tables).flat().find(row => row._id === id) ?? null;
  const query = name => {
    const predicates = [];
    const builder = { eq(key, value) { predicates.push(row => row[key] === value); return builder; } };
    const matching = () => rows(name).filter(row => predicates.every(predicate => predicate(row)));
    const q = {
      withIndex(_index, predicate) { predicate(builder); return q; },
      first: async () => matching()[0] ?? null,
      unique: async () => { const found = matching(); assert.ok(found.length <= 1); return found[0] ?? null; },
      take: async count => matching().slice(0, count),
    };
    return q;
  };
  const ctx = {
    auth: { getUserIdentity: async () => ({ subject: actor }) },
    db: {
      query, get: async id => get(id),
      insert: async (name, values) => { const id = `${name}-${++serial}`; rows(name).push({ _id: id, ...values }); return id; },
      patch: async (id, values) => Object.assign(get(id), values),
    },
    scheduler: { runAt: async () => {}, runAfter: async () => {} },
  };
  return { ctx, rows, as: name => { actor = name; }, call: (mutation, args) => mutation._handler(ctx, args) };
}

test("activated signup policy guards direct creation while honoring signed legacy accounts", async t => {
  const f = fixture(t);
  assert.deepEqual(await f.call(users.publishedPolicies), PUBLISHED_POLICY_PAIR);
  const input = { name: "A saved search", filters: {}, sort: "newest" };
  await assert.rejects(f.call(searches.save, input), /Accept the marketplace Terms/);
  assert.equal(f.rows("savedSearches").length, 0);
  f.as("old");
  await f.call(searches.save, input);
  f.as("new");
  f.rows("policyAcceptances").push({ userId: "new", termsVersion: "test-terms", privacyVersion: "test-privacy", acceptedAt: 1 });
  await f.call(searches.save, input);
  assert.deepEqual(f.rows("savedSearches").map(row => row.userId), ["old", "new"]);
});

test("decline and cancellation remain available to post-cutover accounts without consent", async t => {
  const f = fixture(t);
  f.as("seller");
  await assert.rejects(f.call(offers.respond, { threadId: "openThread", version: 1, action: "counter", dollars: 9000 }), /Accept the marketplace Terms/);
  assert.equal(f.rows("offerThreads")[0].status, "open");
  await f.call(offers.respond, { threadId: "openThread", version: 1, action: "decline" });
  assert.equal(f.rows("offerThreads")[0].status, "declined");
  f.as("new");
  await f.call(offers.cancel, { threadId: "reservedThread", version: 1, reason: "No longer proceeding" });
  assert.equal(f.rows("offerThreads")[1].status, "awaiting_outcome");
});
