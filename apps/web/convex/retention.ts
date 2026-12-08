import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { requireAdmin, isAdmin } from "./lib/authorization";
import { isRecordHeld } from "./lib/retentionHolds";
import { retentionTable } from "./lib/retentionSchema";
import { calendarYearsAfter, EXPORT_MAX_AGE_MS, isDue, RETENTION_PAGE_SIZE } from "./lib/retentionPolicy";

function detail(value: string) {
  const text = value.trim();
  if (text.length < 10 || text.length > 500) throw new Error("Provide a reference or reason of 10–500 characters; do not copy private content");
  return text;
}
function pastTimestamp(value: number) {
  if (!Number.isFinite(value) || value < 0 || value > Date.now()) throw new Error("Enter a valid past timestamp");
  return value;
}
async function audit(ctx: MutationCtx, actorId: Id<"users">, action: string) {
  await ctx.db.insert("adminAuditLog", { actorId, action, source: "retention", reason: "Retention operator action; see restricted record", createdAt: Date.now() });
}

export const placeHold = mutation({
  args: { table: retentionTable, recordId: v.string(), reason: v.string(), responsibleUserId: v.id("users"), reviewAt: v.number() },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const id = ctx.db.normalizeId(args.table, args.recordId);
    if (!id || !await ctx.db.get(id)) throw new Error("Record unavailable");
    const responsible = await ctx.db.get(args.responsibleUserId);
    if (!responsible || !isAdmin(responsible)) throw new Error("Assign an active administrator");
    if (!Number.isFinite(args.reviewAt) || args.reviewAt <= Date.now() || args.reviewAt > calendarYearsAfter(Date.now(), 1)) throw new Error("Schedule review within one year");
    if (await isRecordHeld(ctx, args.table, args.recordId)) throw new Error("This record already has an active preservation hold");
    const appeal = args.table === "trustAppeals" ? await ctx.db.get(id as Id<"trustAppeals">) : null;
    const idHold = await ctx.db.insert("retentionHolds", { ...args, caseReportId: appeal?.reportId, reason: detail(args.reason), createdAt: Date.now(), createdBy: admin._id });
    await audit(ctx, admin._id, "retention_hold_created");
    return idHold;
  },
});
export const reviewHold = mutation({
  args: { id: v.id("retentionHolds"), reason: v.string(), nextReviewAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const hold = await ctx.db.get(args.id);
    if (!hold || hold.releasedAt !== undefined) throw new Error("Active hold unavailable");
    const reason = detail(args.reason);
    if (args.nextReviewAt !== undefined) {
      if (!Number.isFinite(args.nextReviewAt) || args.nextReviewAt <= Date.now() || args.nextReviewAt > calendarYearsAfter(Date.now(), 1)) throw new Error("Schedule review within one year");
      await ctx.db.patch(hold._id, { reason, reviewAt: args.nextReviewAt });
    } else await ctx.db.patch(hold._id, { releasedAt: Date.now(), releasedBy: admin._id, releaseReason: reason });
    await audit(ctx, admin._id, args.nextReviewAt === undefined ? "retention_hold_released" : "retention_hold_reviewed");
  },
});
export const overdueHolds = query({ args: { paginationOpts: paginationOptsValidator, asOf: v.optional(v.number()) }, handler: async (ctx, args) => {
  await requireAdmin(ctx);
  const asOf = args.asOf ?? Date.now();
  if (!Number.isFinite(asOf) || asOf < 0 || asOf > Date.now()) throw new Error("Invalid hold review timestamp");
  const page = await ctx.db.query("retentionHolds").withIndex("by_review", q => q.eq("releasedAt", undefined).lte("reviewAt", asOf))
    .paginate({ ...args.paginationOpts, numItems: Math.min(50, Math.max(1, args.paginationOpts.numItems)) });
  return { ...page, asOf };
} });

export const recordEnforcement = mutation({
  args: { userId: v.id("users"), kind: v.union(v.literal("confirmed_fraud"), v.literal("ban")), decidedAt: v.number(), caseReference: v.string() },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    if (!await ctx.db.get(args.userId)) throw new Error("Account unavailable");
    const id = await ctx.db.insert("enforcementRecords", { ...args, decidedAt: pastTimestamp(args.decidedAt), caseReference: detail(args.caseReference), recordedAt: Date.now(), reviewerId: admin._id });
    await audit(ctx, admin._id, "confirmed_enforcement_recorded");
    return id;
  },
});
export const recordPrivacyRequest = mutation({
  args: { subjectUserId: v.optional(v.id("users")), caseReference: v.string(), kind: v.union(v.literal("access"), v.literal("correction"), v.literal("deletion"), v.literal("other")), receivedAt: v.number() },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    if (args.subjectUserId && !await ctx.db.get(args.subjectUserId)) throw new Error("Account unavailable");
    const id = await ctx.db.insert("privacyRequests", { ...args, caseReference: detail(args.caseReference), receivedAt: pastTimestamp(args.receivedAt), recordedBy: admin._id });
    await audit(ctx, admin._id, "privacy_request_recorded");
    return id;
  },
});
export const resolvePrivacyRequest = mutation({
  args: { id: v.id("privacyRequests"), verificationOutcome: v.union(v.literal("verified"), v.literal("not_verified"), v.literal("not_required")), outcome: v.union(v.literal("fulfilled"), v.literal("partial"), v.literal("denied")), responseSummary: v.string(), finalResponseAt: v.number() },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const row = await ctx.db.get(args.id);
    if (!row) throw new Error("Request unavailable");
    const finalResponseAt = pastTimestamp(args.finalResponseAt);
    if (finalResponseAt < row.receivedAt) throw new Error("Response precedes request");
    const update = { verificationOutcome: args.verificationOutcome, outcome: args.outcome, responseSummary: detail(args.responseSummary), finalResponseAt };
    if (row.finalResponseAt !== undefined) {
      if (Object.entries(update).every(([key, value]) => row[key as keyof typeof row] === value)) return;
      throw new Error("Final response already recorded; record a new request for a follow-up");
    }
    await ctx.db.patch(row._id, update);
    await audit(ctx, admin._id, "privacy_request_resolved");
  },
});

export const registerExport = mutation({
  args: { reference: v.string(), storageId: v.optional(v.id("_storage")) },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    if (args.storageId) {
      const file = await ctx.db.system.get(args.storageId);
      if (!file?.contentType?.includes("gearboxe=retention-export")) throw new Error("Only separately tagged retention exports may be registered for automatic disposal");
    }
    return ctx.db.insert("retentionExports", { ownerId: admin._id, reference: detail(args.reference), storageId: args.storageId, createdAt: Date.now() });
  },
});
export const disposeExport = mutation({
  args: { id: v.id("retentionExports"), externalDisposalConfirmed: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const row = await ctx.db.get(args.id);
    if (!row) throw new Error("Export unavailable");
    if (await isRecordHeld(ctx, "retentionExports", row._id)) throw new Error("Export is under a preservation hold");
    if (row.disposedAt !== undefined) return;
    if (row.storageId) await ctx.storage.delete(row.storageId);
    else if (!args.externalDisposalConfirmed) throw new Error("Confirm deletion of the external copy first");
    await ctx.db.patch(row._id, { disposedAt: Date.now(), usedAt: Date.now() });
    await audit(ctx, admin._id, "temporary_export_disposed");
  },
});

// Public operator reads are paginated and require an active administrator.
export const reviewRecords = query({
  args: { table: v.union(v.literal("privacyRequests"), v.literal("enforcementRecords"), v.literal("retentionExports"), v.literal("trustReports"), v.literal("trustAppeals"), v.literal("eventIncidents")), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const page = await ctx.db.query(args.table).paginate({ ...args.paginationOpts, numItems: Math.min(50, Math.max(1, args.paginationOpts.numItems)) });
    return { ...page, page: page.page.map(row => ({ ...row,
      reviewOverdue: "status" in row && !["resolved", "dismissed"].includes(row.status) && isDue("retentionReviewedAt" in row ? row.retentionReviewedAt ?? row.createdAt : row.createdAt, 1, Date.now()),
      disposalOverdue: "reference" in row && row.disposedAt === undefined && row.createdAt + EXPORT_MAX_AGE_MS <= Date.now(),
    })) };
  },
});
export const acknowledgeCaseReview = mutation({
  args: { table: v.union(v.literal("trustReports"), v.literal("trustAppeals"), v.literal("eventIncidents")), id: v.string() },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const id = ctx.db.normalizeId(args.table, args.id);
    if (!id || !await ctx.db.get(id)) throw new Error("Case unavailable");
    await ctx.db.patch(id, { retentionReviewedAt: Date.now() });
    await audit(ctx, admin._id, "unresolved_case_retention_reviewed");
  },
});

export async function caseClosure(ctx: QueryCtx | MutationCtx, report: Doc<"trustReports">) {
  if (!["resolved", "dismissed"].includes(report.status) || report.resolvedAt === undefined || await isRecordHeld(ctx, "trustReports", report._id)) return undefined;
  // Indexed existence/latest lookups keep even large cases within the transaction
  // read budget. A held appeal protects the case until explicit hold release.
  if (await ctx.db.query("retentionHolds").withIndex("by_case", q => q.eq("caseReportId", report._id).eq("releasedAt", undefined)).first()) return undefined;
  for (const status of ["open", "reviewing"] as const) {
    if (await ctx.db.query("trustAppeals").withIndex("by_report_status", q => q.eq("reportId", report._id).eq("status", status)).first()) return undefined;
  }
  if (await ctx.db.query("trustAppeals").withIndex("by_report_resolved", q => q.eq("reportId", report._id).eq("resolvedAt", undefined)).first()) return undefined;
  const latest = await ctx.db.query("trustAppeals").withIndex("by_report_resolved", q => q.eq("reportId", report._id)).order("desc").first();
  return Math.max(report.resolvedAt, latest?.resolvedAt ?? report.resolvedAt);
}

const phases = ["trustNotes", "trustAppeals", "trustReports", "eventIncidents", "identityReviewHistory", "identityReviews", "policyAcceptances", "enforcementRecords", "privacyRequests", "adminAuditLog", "userBlocks", "retentionExports", "retentionHolds"] as const;
export const sweep = internalMutation({
  args: { phase: v.union(...phases.map(phase => v.literal(phase))), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { phase, cursor }) => {
    const now = Date.now();
    const page = await ctx.db.query(phase).paginate({ cursor, numItems: RETENTION_PAGE_SIZE });
    let deleted = 0;
    for (const row of page.page) {
      if (phase !== "retentionHolds" && await isRecordHeld(ctx, phase, row._id)) continue;
      let due = false;
      if (phase === "trustNotes") {
        const note = row as Doc<"trustNotes">;
        const report = await ctx.db.get(note.reportId);
        due = !!report && isDue(await caseClosure(ctx, report), 2, now);
      } else if (phase === "trustAppeals") {
        const appeal = row as Doc<"trustAppeals">;
        const report = appeal.reportId ? await ctx.db.get(appeal.reportId) : null;
        const closure = report ? await caseClosure(ctx, report) : appeal.resolvedAt;
        due = appeal.status === "resolved" && isDue(closure === undefined || appeal.resolvedAt === undefined ? undefined : Math.max(closure, appeal.resolvedAt), 2, now);
      } else if (phase === "trustReports") {
        const report = row as Doc<"trustReports">;
        due = isDue(await caseClosure(ctx, report), 2, now) && !await ctx.db.query("trustNotes").withIndex("by_report", q => q.eq("reportId", report._id)).first() && !await ctx.db.query("trustAppeals").withIndex("by_report", q => q.eq("reportId", report._id)).first();
      } else if (phase === "eventIncidents") {
        const incident = row as Doc<"eventIncidents">;
        due = incident.status === "resolved" && isDue(incident.resolvedAt, 2, now) && !await isRecordHeld(ctx, "events", incident.eventId);
      } else if (phase === "identityReviewHistory") {
        const history = row as Doc<"identityReviewHistory">;
        if (await isRecordHeld(ctx, "identityReviews", history.sourceReviewId)) continue;
        const user = await ctx.db.get(history.userId);
        const at = user?.deletedAt === undefined ? history.supersededAt : Math.min(history.supersededAt, user.deletedAt);
        due = isDue(at, 2, now);
      } else if (phase === "identityReviews" || phase === "policyAcceptances") {
        const record = row as Doc<"identityReviews"> | Doc<"policyAcceptances">;
        const user = await ctx.db.get(record.userId);
        due = isDue(user?.deletedAt, phase === "policyAcceptances" ? 6 : 2, now);
      } else if (phase === "enforcementRecords") {
        due = isDue((row as Doc<"enforcementRecords">).decidedAt, 5, now);
      } else if (phase === "privacyRequests") {
        due = isDue((row as Doc<"privacyRequests">).finalResponseAt, 2, now);
      } else if (phase === "adminAuditLog") {
        due = isDue((row as Doc<"adminAuditLog">).createdAt, 2, now);
      } else if (phase === "userBlocks") {
        const block = row as Doc<"userBlocks">;
        const [owner, target] = await Promise.all([ctx.db.get(block.userId), ctx.db.get(block.blockedUserId)]);
        due = owner?.deletedAt !== undefined || target?.deletedAt !== undefined;
      } else if (phase === "retentionExports") {
        const file = row as Doc<"retentionExports">;
        if (file.disposedAt === undefined && file.storageId && (file.usedAt !== undefined || file.createdAt + EXPORT_MAX_AGE_MS <= now)) {
          await ctx.storage.delete(file.storageId);
          await ctx.db.patch(file._id, { disposedAt: now });
        }
        // External exports are flagged for the responsible operator, never falsely marked deleted.
        due = isDue(file.disposedAt, 2, now);
      } else if (phase === "retentionHolds") {
        due = isDue((row as Doc<"retentionHolds">).releasedAt, 2, now);
      }
      if (due) { await ctx.db.delete(row._id); deleted++; }
    }
    const next = phases[phases.indexOf(phase) + 1];
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.retention.sweep, { phase, cursor: page.continueCursor });
    else if (next) await ctx.scheduler.runAfter(0, internal.retention.sweep, { phase: next, cursor: null });
    return { scanned: page.page.length, deleted, isDone: page.isDone };
  },
});
