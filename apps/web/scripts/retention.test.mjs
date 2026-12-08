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
const retention = await import("../convex/retention.ts");
const { calendarYearsAfter } = await import("../convex/lib/retentionPolicy.ts");
const { isRecordHeld } = await import("../convex/lib/retentionHolds.ts");
const at = value => Date.parse(value);
const now = at("2035-06-15T12:00:00Z");
const old = at("2026-06-15T12:00:00Z");
function fixture(t, clock = () => now) {
  t.mock.method(Date, "now", clock);
  let actor = "admin", seq = 0;
  const tables = { users: [{ _id: "admin", externalId: "admin", role: "admin" }, { _id: "member", externalId: "member", role: "user" }, { _id: "deleted", role: "user", deletedAt: old }] };
  const rows = name => tables[name] ??= [];
  const get = async id => Object.values(tables).flat().find(row => row._id === id) ?? null;
  const query = name => {
    let index = "", direction = "asc";
    const checks = [];
    const cmp = { eq(k, v) { checks.push(r => r[k] === v); return cmp; }, lte(k, v) { checks.push(r => r[k] <= v); return cmp; } };
    const found = () => rows(name).filter(r => checks.every(check => check(r))).sort((a, b) => {
      const diff = index === "by_report_resolved" ? (a.resolvedAt ?? -Infinity) - (b.resolvedAt ?? -Infinity) : a._id.localeCompare(b._id);
      return direction === "desc" ? -diff : diff;
    });
    const q = { withIndex(name, fn) { index = name; fn(cmp); return q; }, order(value) { direction = value; return q; }, first: async () => found()[0] ?? null,
      unique: async () => found()[0] ?? null, take: async n => found().slice(0, n),
      paginate: async ({ cursor, numItems }) => {
        const all = found().filter(r => cursor === null || r._id > cursor);
        const page = all.slice(0, numItems);
        return { page, isDone: all.length <= numItems, continueCursor: page.at(-1)?._id ?? cursor };
      } };
    return q;
  };
  const scheduled = [], deletedStorage = [];
  const ctx = { auth: { getUserIdentity: async () => actor ? { subject: actor } : null },
    db: { get, query, normalizeId: (table, id) => rows(table).some(row => row._id === id) ? id : null,
      insert: async (name, data) => { const id = `${name}-${++seq}`; rows(name).push({ _id: id, ...data }); return id; },
      patch: async (id, data) => Object.assign(await get(id), data),
      delete: async id => { for (const list of Object.values(tables)) { const i = list.findIndex(r => r._id === id); if (i >= 0) list.splice(i, 1); } },
      system: { get: async id => ({ _id: id, contentType: id === "export-file" ? "application/json; gearboxe=retention-export" : "image/webp" }) } },
    storage: { delete: async id => deletedStorage.push(id) },
    scheduler: { runAfter: async (...args) => scheduled.push(args) } };
  const put = (name, data) => { const row = { _id: `${name}-${++seq}`, ...data }; rows(name).push(row); return row; };
  const hold = (table, recordId) => put("retentionHolds", { table, recordId, caseReportId: table === "trustAppeals" ? rows(table).find(r => r._id === recordId)?.reportId : undefined, createdAt: old, reviewAt: old, responsibleUserId: "admin" });
  return { ctx, rows, put, hold, scheduled, deletedStorage, as: value => { actor = value; }, sweep: phase => retention.sweep._handler(ctx, { phase, cursor: null }) };
}

test("calendar years clamp leap day without converting retention to fixed day counts", () => {
  assert.equal(calendarYearsAfter(at("2024-02-29T13:45:00Z"), 2), at("2026-02-28T13:45:00Z"));
  assert.equal(calendarYearsAfter(at("2024-02-29T13:45:00Z"), 4), at("2028-02-29T13:45:00Z"));
  assert.throws(() => calendarYearsAfter(NaN, 2), /Invalid/);
});

test("administrators can page through every overdue preservation hold", async t => {
  let clock = now;
  const f = fixture(t, () => clock);
  for (let index = 0; index < 125; index++) f.put("retentionHolds", { releasedAt: undefined, reviewAt: now - 1, recordId: `record-${index}` });
  f.put("retentionHolds", { releasedAt: undefined, reviewAt: now + 1, recordId: "future" });
  f.put("retentionHolds", { releasedAt: now - 1, reviewAt: now - 1, recordId: "released" });
  const seen = new Set();
  let cursor = null;
  let asOf;
  while (true) {
    const result = await retention.overdueHolds._handler(f.ctx, { paginationOpts: { cursor, numItems: 100 }, asOf });
    assert.ok(result.page.length <= 50);
    for (const hold of result.page) seen.add(hold.recordId);
    if (result.isDone) break;
    cursor = result.continueCursor;
    asOf = result.asOf;
    clock += 1000;
  }
  assert.equal(seen.size, 125);
  assert.ok(!seen.has("future"));
  assert.ok(!seen.has("released"));
  f.as("member");
  await assert.rejects(retention.overdueHolds._handler(f.ctx, { paginationOpts: { cursor: null, numItems: 50 } }), /Administrator/);
});

test("consent keeps active accounts and removes deleted-account evidence only at six-year deadline", async t => {
  const f = fixture(t);
  f.put("users", { _id: "recently-deleted", deletedAt: at("2030-01-01T00:00:00Z") });
  for (const userId of ["member", "deleted", "recently-deleted", "missing"]) f.put("policyAcceptances", { userId, acceptedAt: old });
  await f.sweep("policyAcceptances");
  assert.deepEqual(f.rows("policyAcceptances").map(r => r.userId), ["member", "recently-deleted", "missing"]);
});

test("identity current/history deadlines and source-record holds preserve only justified evidence", async t => {
  const f = fixture(t);
  f.put("identityReviews", { _id: "held-source", userId: "deleted" });
  f.hold("identityReviews", "held-source");
  f.put("identityReviews", { userId: "member" });
  f.put("identityReviews", { userId: "deleted" });
  const protectedHistory = f.put("identityReviewHistory", { userId: "deleted", sourceReviewId: "held-source", supersededAt: old });
  f.put("identityReviewHistory", { userId: "member", sourceReviewId: "unheld", supersededAt: old });
  await f.sweep("identityReviewHistory"); await f.sweep("identityReviews");
  assert.deepEqual(f.rows("identityReviewHistory"), [protectedHistory]);
  assert.equal(f.rows("identityReviews").length, 2);
});

test("open appeals, missing closure timestamps and explicit holds prevent case cleanup", async t => {
  const f = fixture(t);
  const report = f.put("trustReports", { status: "resolved", resolvedAt: old });
  const note = f.put("trustNotes", { reportId: report._id });
  const appeal = f.put("trustAppeals", { reportId: report._id, status: "open", createdAt: old });
  const legacy = f.put("trustReports", { status: "resolved", updatedAt: old });
  await f.sweep("trustNotes"); await f.sweep("trustReports");
  assert.ok(f.rows("trustNotes").includes(note)); assert.ok(f.rows("trustReports").includes(legacy));
  appeal.status = "resolved"; appeal.resolvedAt = old;
  const hold = f.hold("trustAppeals", appeal._id);
  await f.sweep("trustNotes"); await f.sweep("trustAppeals");
  assert.equal(f.rows("trustNotes").length, 1); assert.equal(f.rows("trustAppeals").length, 1);
  hold.releasedAt = now;
  await f.sweep("trustNotes"); await f.sweep("trustAppeals"); await f.sweep("trustReports");
  assert.equal(f.rows("trustNotes").length, 0); assert.equal(f.rows("trustAppeals").length, 0);
  assert.deepEqual(f.rows("trustReports"), [legacy]);
});

test("late appeal starts case retention from final resolution, not original report closure", async t => {
  const f = fixture(t);
  const report = f.put("trustReports", { status: "resolved", resolvedAt: old });
  const appeal = f.put("trustAppeals", { reportId: report._id, status: "resolved", resolvedAt: now - 1000 });
  f.put("trustNotes", { reportId: report._id });
  await f.sweep("trustNotes"); await f.sweep("trustAppeals"); await f.sweep("trustReports");
  assert.equal(f.rows("trustNotes").length, 1); assert.ok(f.rows("trustAppeals").includes(appeal)); assert.ok(f.rows("trustReports").includes(report));
});

test("audit, minimal enforcement and final privacy response use their separate deadlines", async t => {
  const f = fixture(t);
  const boundary = at("2033-06-15T12:00:00Z");
  f.put("adminAuditLog", { createdAt: boundary });
  const recent = f.put("adminAuditLog", { createdAt: boundary + 1 });
  f.put("enforcementRecords", { decidedAt: old });
  const currentEnforcement = f.put("enforcementRecords", { decidedAt: boundary });
  f.put("privacyRequests", { finalResponseAt: boundary });
  const open = f.put("privacyRequests", { receivedAt: old });
  await f.sweep("adminAuditLog"); await f.sweep("enforcementRecords"); await f.sweep("privacyRequests");
  assert.deepEqual(f.rows("adminAuditLog"), [recent]); assert.deepEqual(f.rows("enforcementRecords"), [currentEnforcement]); assert.deepEqual(f.rows("privacyRequests"), [open]);
});

test("holds remain active after review date and need authorized explicit release", async t => {
  const f = fixture(t);
  const record = f.put("adminAuditLog", { createdAt: old });
  f.as("member");
  await assert.rejects(retention.placeHold._handler(f.ctx, { table: "adminAuditLog", recordId: record._id, reason: "Documented case reference", responsibleUserId: "admin", reviewAt: now + 1000 }), /Administrator/);
  f.as("admin");
  const id = await retention.placeHold._handler(f.ctx, { table: "adminAuditLog", recordId: record._id, reason: "Documented case reference", responsibleUserId: "admin", reviewAt: now + 1000 });
  f.rows("retentionHolds")[0].reviewAt = now - 1;
  assert.equal(await isRecordHeld(f.ctx, "adminAuditLog", record._id), true);
  await f.sweep("adminAuditLog"); assert.ok(f.rows("adminAuditLog").includes(record));
  await retention.reviewHold._handler(f.ctx, { id, reason: "Case preservation obligation ended" });
  await f.sweep("adminAuditLog"); assert.ok(!f.rows("adminAuditLog").includes(record));
});

test("temporary exports delete only tagged managed copies; external disposal is never fabricated", async t => {
  const f = fixture(t);
  await assert.rejects(retention.registerExport._handler(f.ctx, { reference: "Support export case reference", storageId: "private-photo" }), /tagged/);
  const managed = f.put("retentionExports", { storageId: "export-file", createdAt: old });
  const external = f.put("retentionExports", { reference: "Restricted external export", createdAt: old });
  const held = f.put("retentionExports", { storageId: "held-export", createdAt: old }); f.hold("retentionExports", held._id);
  await f.sweep("retentionExports");
  assert.deepEqual(f.deletedStorage, ["export-file"]); assert.equal(managed.disposedAt, now); assert.equal(external.disposedAt, undefined); assert.equal(held.disposedAt, undefined);
  await assert.rejects(retention.disposeExport._handler(f.ctx, { id: external._id }), /Confirm deletion/);
  await retention.disposeExport._handler(f.ctx, { id: external._id, externalDisposalConfirmed: true });
  assert.equal(external.disposedAt, now);
});

test("bounded sweep advances past held records without deleting ordinary conversations or photos", async t => {
  const f = fixture(t);
  for (let i = 0; i < 65; i++) { const row = f.put("adminAuditLog", { createdAt: old }); if (i === 0) f.hold("adminAuditLog", row._id); }
  const conversation = f.put("wantedMessages", { createdAt: old, content: "Retained private history" });
  const photo = f.put("wantedReplyPhotos", { createdAt: old, messageId: conversation._id });
  let args = { phase: "adminAuditLog", cursor: null };
  while (args) {
    f.scheduled.length = 0;
    const result = await retention.sweep._handler(f.ctx, args);
    assert.ok(result.scanned <= 30);
    args = f.scheduled.map(call => call[2]).find(next => next.phase === "adminAuditLog");
  }
  assert.equal(f.rows("adminAuditLog").length, 1);
  assert.deepEqual(f.rows("wantedMessages"), [conversation]); assert.deepEqual(f.rows("wantedReplyPhotos"), [photo]);
});

test("restarting a partially completed sweep clears remaining due records without touching recent ones", async t => {
  const f = fixture(t);
  for (let i = 0; i < 65; i++) f.put("adminAuditLog", { createdAt: old });
  const recent = f.put("adminAuditLog", { createdAt: now });

  const first = await retention.sweep._handler(f.ctx, { phase: "adminAuditLog", cursor: null });
  assert.equal(first.scanned, 30);
  assert.equal(first.deleted, 30);
  // Simulate losing the scheduled continuation and restarting the phase from
  // the beginning after the first page has committed.
  let args = { phase: "adminAuditLog", cursor: null };
  let pages = 0;
  while (args) {
    assert.ok(++pages <= 4, "restart must advance through the remaining pages");
    f.scheduled.length = 0;
    await retention.sweep._handler(f.ctx, args);
    args = f.scheduled.map(call => call[2]).find(next => next.phase === "adminAuditLog");
  }
  assert.deepEqual(f.rows("adminAuditLog"), [recent]);
  const retry = await retention.sweep._handler(f.ctx, { phase: "adminAuditLog", cursor: null });
  assert.equal(retry.deleted, 0);
  assert.deepEqual(f.rows("adminAuditLog"), [recent]);
});

test("inert blocks are removed from either side while a documented preservation hold survives", async t => {
  const f = fixture(t);
  f.put("userBlocks", { userId: "deleted", blockedUserId: "member" });
  f.put("userBlocks", { userId: "member", blockedUserId: "deleted" });
  const held = f.put("userBlocks", { userId: "member", blockedUserId: "deleted" }); f.hold("userBlocks", held._id);
  await f.sweep("userBlocks"); assert.deepEqual(f.rows("userBlocks"), [held]);
});

test("privacy case close is authorized, timestamped and idempotent without resetting retention", async t => {
  const f = fixture(t);
  const id = await retention.recordPrivacyRequest._handler(f.ctx, { subjectUserId: "member", kind: "deletion", receivedAt: old, caseReference: "Privacy case CASE-123" });
  const args = { id, verificationOutcome: "verified", outcome: "fulfilled", responseSummary: "Deletion completed; retained history explained", finalResponseAt: now - 1000 };
  await retention.resolvePrivacyRequest._handler(f.ctx, args);
  await retention.resolvePrivacyRequest._handler(f.ctx, args);
  await assert.rejects(retention.resolvePrivacyRequest._handler(f.ctx, { ...args, finalResponseAt: now }), /already recorded/);
  f.as("member"); await assert.rejects(retention.reviewRecords._handler(f.ctx, { table: "privacyRequests", paginationOpts: { cursor: null, numItems: 30 } }), /Administrator/);
});


test("large resolved cases use indexed closure checks and retain an appeal hold anywhere in the case", async t => {
  const f = fixture(t);
  const report = f.put("trustReports", { status: "resolved", resolvedAt: old });
  f.put("trustNotes", { reportId: report._id });
  let last;
  for (let i = 0; i < 150; i++) last = f.put("trustAppeals", { reportId: report._id, status: "resolved", resolvedAt: old + i });
  const held = await retention.placeHold._handler(f.ctx, { table: "trustAppeals", recordId: last._id, reason: "Preserve evidence for review", responsibleUserId: "admin", reviewAt: now + 86400000 });
  assert.equal(f.rows("retentionHolds").find(r => r._id === held).caseReportId, report._id);
  await f.sweep("trustNotes");
  assert.equal(f.rows("trustNotes").length, 1);
  await retention.reviewHold._handler(f.ctx, { id: held, reason: "Reviewed evidence and released" });
  await f.sweep("trustNotes");
  assert.equal(f.rows("trustNotes").length, 0);
  let cursor = null;
  do {
    const result = await retention.sweep._handler(f.ctx, { phase: "trustAppeals", cursor });
    if (result.isDone) break;
    cursor = f.scheduled.at(-1)[2].cursor;
  } while (true);
  await f.sweep("trustReports");
  assert.equal(f.rows("trustAppeals").length, 0);
  assert.equal(f.rows("trustReports").length, 0);
});

test("annual unresolved-case reviews and external export deadlines stay visible without implying resolution or disposal", async t => {
  const f = fixture(t);
  const overdue = f.put("trustReports", { status: "open", createdAt: old });
  f.put("trustReports", { status: "reviewing", createdAt: old, retentionReviewedAt: now - 1000 });
  f.put("trustReports", { status: "resolved", createdAt: old, resolvedAt: old });
  const args = { table: "trustReports", paginationOpts: { cursor: null, numItems: 50 } };
  let page = await retention.reviewRecords._handler(f.ctx, args);
  assert.deepEqual(page.page.filter(row => row.reviewOverdue).map(row => row._id), [overdue._id]);
  await retention.acknowledgeCaseReview._handler(f.ctx, { table: "trustReports", id: overdue._id });
  page = await retention.reviewRecords._handler(f.ctx, args);
  assert.equal(page.page.some(row => row.reviewOverdue), false);
  assert.equal(overdue.status, "open");
  assert.equal(overdue.resolvedAt, undefined);
  f.put("retentionExports", { reference: "External support copy", createdAt: old });
  const exports = await retention.reviewRecords._handler(f.ctx, { table: "retentionExports", paginationOpts: { cursor: null, numItems: 50 } });
  assert.equal(exports.page[0].disposalOverdue, true);
  assert.equal(exports.page[0].disposedAt, undefined);
});
