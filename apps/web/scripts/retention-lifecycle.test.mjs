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

const trust = await import("../convex/trust.ts");
const documents = await import("../convex/trustDocuments.ts");

function fixture(t) {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  let subject = "clerk-admin";
  let sequence = 0;
  const tables = {
    users: [
      { _id: "admin", externalId: "clerk-admin", role: "admin" },
      { _id: "owner", externalId: "clerk-owner", role: "user" },
    ],
    trustReports: [{ _id: "report", reporterId: "owner", targetUserId: "owner", status: "open", createdAt: 10, updatedAt: 10 }],
    trustAppeals: [{ _id: "appeal", userId: "owner", reportId: "report", status: "open", createdAt: 20, updatedAt: 20 }],
    trustNotes: [], adminAuditLog: [], identityReviews: [], identityReviewHistory: [], trustRateLimits: [],
    ownershipDocuments: [], ownershipUploadLeases: [], retentionHolds: [],
  };
  const deletedStorage = [];
  const scheduled = [];
  const query = table => {
    const predicates = [];
    const builder = {
      eq(field, value) { predicates.push(row => row[field] === value); return builder; },
      lt(field, value) { predicates.push(row => row[field] < value); return builder; },
      lte(field, value) { predicates.push(row => row[field] <= value); return builder; },
    };
    const rows = () => tables[table].filter(row => predicates.every(predicate => predicate(row)));
    const q = {
      withIndex(_name, callback) { callback(builder); return q; },
      unique: async () => { const found = rows(); assert.ok(found.length <= 1); return found[0] ?? null; },
      collect: async () => rows(),
      first: async () => rows()[0] ?? null,
      take: async count => rows().slice(0, count),
      paginate: async ({ cursor, numItems }) => {
        const remaining = rows().filter(row => cursor === null || row._id > cursor).sort((a, b) => a._id.localeCompare(b._id));
        const page = remaining.slice(0, numItems);
        return { page, isDone: remaining.length <= numItems, continueCursor: page.at(-1)?._id ?? cursor };
      },
    };
    return q;
  };
  const ctx = {
    auth: { getUserIdentity: async () => ({ subject }) },
    db: {
      query,
      get: async id => Object.values(tables).flat().find(row => row._id === id) ?? null,
      insert: async (table, fields) => {
        const id = `row-${++sequence}`;
        tables[table].push({ _id: id, ...fields });
        return id;
      },
      patch: async (id, fields) => {
        const row = await ctx.db.get(id);
        assert.ok(row);
        Object.assign(row, fields);
      },
      delete: async id => {
        for (const table of Object.values(tables)) {
          const index = table.findIndex(row => row._id === id);
          if (index >= 0) table.splice(index, 1);
        }
      },
    },
    storage: { delete: async id => deletedStorage.push(id) },
    scheduler: { runAfter: async (...args) => scheduled.push(args) },
  };
  return { ctx, tables, deletedStorage, scheduled, as: value => { subject = value; }, at: value => t.mock.timers.setTime(value) };
}

test("report closure is stable across notes and retries, but reopening starts a new retention period", async t => {
  const f = fixture(t);
  const moderate = status => trust.moderateReport._handler(f.ctx, { reportId: "report", status, reason: "spam", note: "Test case decision" });
  await moderate("resolved");
  assert.equal(f.tables.trustReports[0].resolvedAt, 1_000_000);
  f.at(2_000_000);
  await moderate("resolved");
  assert.equal(f.tables.trustReports[0].resolvedAt, 1_000_000);
  assert.equal(f.tables.trustReports[0].updatedAt, 2_000_000);
  await moderate("reviewing");
  assert.equal(f.tables.trustReports[0].resolvedAt, undefined);
  f.at(3_000_000);
  await moderate("dismissed");
  assert.equal(f.tables.trustReports[0].resolvedAt, 3_000_000);
  f.at(4_000_000);
  await moderate("dismissed");
  assert.equal(f.tables.trustReports[0].resolvedAt, 3_000_000);
});

test("legacy closed report gets an explicit date without inferring closure from creation", async t => {
  const f = fixture(t);
  f.tables.trustReports[0].status = "resolved";
  await trust.moderateReport._handler(f.ctx, { reportId: "report", status: "resolved", reason: "spam", note: "Explicit final review" });
  assert.equal(f.tables.trustReports[0].resolvedAt, 1_000_000);
});

test("appeal final-resolution timestamp survives a repeated response", async t => {
  const f = fixture(t);
  const resolve = () => trust.resolveAppeal._handler(f.ctx, { appealId: "appeal", response: "Final review complete" });
  await resolve();
  assert.equal(f.tables.trustAppeals[0].resolvedAt, 1_000_000);
  f.at(2_000_000);
  await resolve();
  assert.equal(f.tables.trustAppeals[0].resolvedAt, 1_000_000);
  assert.equal(f.tables.trustAppeals[0].updatedAt, 2_000_000);
});

test("final appeal closure advances its closed case deadline without changing a reopened case", async t => {
  const f = fixture(t);
  const report = f.tables.trustReports[0];
  report.status = "resolved";
  report.resolvedAt = 100;
  await trust.resolveAppeal._handler(f.ctx, { appealId: "appeal", response: "Final appeal decision" });
  assert.equal(report.resolvedAt, 1_000_000);
  f.at(2_000_000);
  await trust.resolveAppeal._handler(f.ctx, { appealId: "appeal", response: "Final appeal decision" });
  assert.equal(report.resolvedAt, 1_000_000);
  await trust.moderateReport._handler(f.ctx, { reportId: "report", status: "reviewing", reason: "spam", note: "Reopened investigation" });
  f.tables.trustAppeals[0].status = "open";
  f.tables.trustAppeals[0].resolvedAt = undefined;
  f.at(3_000_000);
  await trust.resolveAppeal._handler(f.ctx, { appealId: "appeal", response: "Separate appeal complete" });
  assert.equal(report.status, "reviewing");
  assert.equal(report.resolvedAt, undefined);
});

test("rejected identity reapplication preserves the old decision once and keeps one current review", async t => {
  const f = fixture(t);
  f.tables.identityReviews.push({ _id: "identity", userId: "owner", status: "rejected", createdAt: 10, updatedAt: 20, reviewerId: "admin", reason: "Original decision" });
  f.as("clerk-owner");
  assert.equal(await trust.requestIdentityReview._handler(f.ctx, {}), "identity");
  const archived = f.tables.identityReviewHistory[0];
  assert.equal(archived.status, "rejected");
  assert.equal(archived.reason, "Original decision");
  assert.equal(archived.sourceReviewId, "identity");
  assert.equal(archived.updatedAt, 20);
  assert.equal(archived.supersededAt, 1_000_000);
  assert.equal(f.tables.identityReviews[0].status, "pending");
  assert.equal(f.tables.identityReviews[0].reason, undefined);
  f.at(2_000_000);
  await trust.requestIdentityReview._handler(f.ctx, {});
  assert.equal(f.tables.identityReviewHistory.length, 1);
  assert.equal(f.tables.identityReviews.length, 1);
});

test("identity decision correction archives the previous decision and identical retries do not reset time", async t => {
  const f = fixture(t);
  f.tables.identityReviews.push({ _id: "identity", userId: "owner", status: "pending", createdAt: 10, updatedAt: 20 });
  const decide = (verified, reason) => trust.reviewIdentity._handler(f.ctx, { reviewId: "identity", verified, reason });
  await decide(true, "Verified from approved evidence");
  assert.equal(f.tables.identityReviewHistory.length, 0);
  f.at(2_000_000);
  await decide(true, "Verified from approved evidence");
  assert.equal(f.tables.identityReviews[0].updatedAt, 1_000_000);
  assert.equal(f.tables.identityReviewHistory.length, 0);
  f.at(3_000_000);
  await decide(false, "Correction after review");
  assert.equal(f.tables.identityReviewHistory.length, 1);
  assert.equal(f.tables.identityReviewHistory[0].status, "verified");
  assert.equal(f.tables.identityReviewHistory[0].supersededAt, 3_000_000);
  assert.equal(f.tables.identityReviews[0].status, "rejected");
  f.at(4_000_000);
  await decide(false, "Correction after review");
  assert.equal(f.tables.identityReviewHistory.length, 1);
  assert.equal(f.tables.identityReviews[0].updatedAt, 3_000_000);
});

test("moderators cannot change identity or document decisions after account deletion", async t => {
  const f = fixture(t);
  const owner = f.tables.users.find(user => user._id === "owner");
  owner.deletedAt = 500_000;
  f.tables.identityReviews.push({ _id: "identity", userId: "owner", status: "verified", createdAt: 10, updatedAt: 20, reason: "Original decision" });
  f.tables.ownershipDocuments.push({ _id: "document", userId: "owner", status: "pending", expiresAt: 2_000_000 });
  await assert.rejects(trust.reviewIdentity._handler(f.ctx, {
    reviewId: "identity", verified: false, reason: "Late correction",
  }), /Review unavailable/);
  await assert.rejects(trust.reviewDocument._handler(f.ctx, {
    documentId: "document", verified: true, reason: "Late review",
  }), /Document unavailable/);
  assert.equal(f.tables.identityReviews[0].status, "verified");
  assert.equal(f.tables.identityReviewHistory.length, 0);
  assert.equal(f.tables.ownershipDocuments[0].status, "pending");
  assert.equal(f.tables.adminAuditLog.length, 0);
});

test("retention lifecycle writes keep administrator authorization", async t => {
  const f = fixture(t);
  f.as("clerk-owner");
  await assert.rejects(trust.moderateReport._handler(f.ctx, { reportId: "report", status: "resolved", reason: "spam", note: "Unauthorized" }), /Administrator/);
  await assert.rejects(trust.resolveAppeal._handler(f.ctx, { appealId: "appeal", response: "Unauthorized" }), /Administrator/);
  await assert.rejects(trust.reviewIdentity._handler(f.ctx, { reviewId: "identity", verified: true, reason: "Unauthorized" }), /Administrator/);
  assert.equal(f.tables.adminAuditLog.length, 0);
  assert.equal(f.tables.trustReports[0].resolvedAt, undefined);
});

test("held expired ownership documents cannot starve later cleanup pages or regain download access", async t => {
  const f = fixture(t);
  for (let index = 1; index <= 101; index++) {
    const id = `document-${String(index).padStart(3, "0")}`;
    f.tables.ownershipDocuments.push({ _id: id, userId: "owner", storageId: `storage-${index}`, expiresAt: 100 });
    if (index <= 100) f.tables.retentionHolds.push({ _id: `hold-${index}`, table: "ownershipDocuments", recordId: id, reviewAt: 200 });
  }
  await trust.cleanupDocuments._handler(f.ctx, {});
  assert.deepEqual(f.deletedStorage, []);
  assert.equal(f.scheduled.length, 1);
  assert.deepEqual(f.scheduled[0][2], { cursor: "document-100", before: 1_000_000 });
  f.at(2_000_000);
  await trust.cleanupDocuments._handler(f.ctx, f.scheduled[0][2]);
  assert.deepEqual(f.deletedStorage, ["storage-101"]);
  assert.equal(f.tables.ownershipDocuments.length, 100);
  assert.equal(f.scheduled.length, 2);
  await assert.rejects(documents.authorizeDownload._handler(f.ctx, { documentId: "document-001" }), /unavailable/);
  f.tables.retentionHolds[0].releasedAt = 2_000_000;
  await trust.cleanupDocuments._handler(f.ctx, {});
  assert.deepEqual(f.deletedStorage, ["storage-101", "storage-1"]);
  assert.equal(f.tables.ownershipDocuments.length, 99);
});
