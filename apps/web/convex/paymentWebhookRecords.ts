import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireAdmin } from "./lib/authorization";
import { isRecordHeld } from "./lib/retentionHolds";

// Stripe supports manual event resend for up to 30 days. Keep the exact-event
// replay guard for one additional day, then remove completed processing logs.
const COMPLETED_REPLAY_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;

export const record = internalMutation({
  args: { eventId: v.string(), type: v.string(), objectId: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("stripeWebhookEvents").withIndex("by_event", q => q.eq("eventId", args.eventId)).unique();
    if (existing) return existing;
    const now = Date.now();
    const id = await ctx.db.insert("stripeWebhookEvents", { ...args, status: "pending", attempts: 0, nextAttemptAt: now, createdAt: now, updatedAt: now });
    return (await ctx.db.get(id))!;
  },
});
export const claim = internalMutation({
  args: { eventId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("stripeWebhookEvents").withIndex("by_event", q => q.eq("eventId", args.eventId)).unique();
    if (!row || row.status === "completed" || row.status === "failed" || row.nextAttemptAt > Date.now()) return null;
    await ctx.db.patch(row._id, { status: "processing", attempts: row.attempts + 1, nextAttemptAt: Date.now() + 5 * 60_000, updatedAt: Date.now() });
    return row;
  },
});
export const finish = internalMutation({
  args: { eventId: v.string(), error: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("stripeWebhookEvents").withIndex("by_event", q => q.eq("eventId", args.eventId)).unique();
    if (!row || row.status === "completed") return;
    if (!args.error) {
      // The completed row is only an exact-event replay guard. Reconciliation
      // reads type/objectId before completion; retry diagnostics are no longer
      // needed and should not remain in the ledger.
      await ctx.db.patch(row._id, { status: "completed", type: "", objectId: "", attempts: 0,
        nextAttemptAt: 0, lastError: undefined, updatedAt: Date.now() });
      return;
    }
    await ctx.db.patch(row._id, { status: row.attempts >= 12 ? "failed" : "pending", lastError: args.error,
      nextAttemptAt: Date.now() + Math.min(3_600_000, 30_000 * 2 ** row.attempts), updatedAt: Date.now() });
  },
});
export const due = internalQuery({ args: {}, handler: async ctx => (await Promise.all(["pending", "processing"].map(status => ctx.db.query("stripeWebhookEvents").withIndex("by_status_due", q => q.eq("status", status).lte("nextAttemptAt", Date.now())).take(25)))).flat() });
export const purgeCompleted = internalMutation({
  args: { cursor: v.union(v.string(), v.null()), cutoff: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // Deletion remains off until the operator approves and configures this
    // separate processing-log window in the target Convex deployment.
    const configuredDays = process.env.STRIPE_WEBHOOK_COMPLETED_RETENTION_DAYS;
    if (!configuredDays) return;
    if (configuredDays !== "31") throw new Error("Unsupported completed Stripe webhook retention period");
    const cutoff = args.cutoff ?? Date.now() - COMPLETED_REPLAY_WINDOW_MS;
    if (!Number.isFinite(cutoff) || cutoff < 0 || cutoff > Date.now() - COMPLETED_REPLAY_WINDOW_MS) throw new Error("Invalid webhook retention cutoff");
    const page = await ctx.db.query("stripeWebhookEvents")
      .withIndex("by_status_created", q => q.eq("status", "completed").lte("createdAt", cutoff))
      .paginate({ cursor: args.cursor, numItems: 50 });
    for (const row of page.page) {
      if (!await isRecordHeld(ctx, "stripeWebhookEvents", row._id)) await ctx.db.delete(row._id);
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.paymentWebhookRecords.purgeCompleted, { cursor: page.continueCursor, cutoff });
  },
});
export const getFailures = query({ args: {}, handler: async ctx => { await requireAdmin(ctx); return (await Promise.all(["pending", "processing", "failed"].map(status => ctx.db.query("stripeWebhookEvents").withIndex("by_status_due", q => q.eq("status", status)).take(50)))).flat(); } });
export const retry = mutation({ args: { eventId: v.string() }, handler: async (ctx, args) => {
  const admin = await requireAdmin(ctx);
  const row = await ctx.db.query("stripeWebhookEvents").withIndex("by_event", q => q.eq("eventId", args.eventId)).unique();
  if (!row || row.status !== "failed") throw new Error("Failed webhook not found");
  await ctx.db.patch(row._id, { status: "pending", attempts: 0, nextAttemptAt: Date.now(), updatedAt: Date.now() });
  await ctx.db.insert("adminAuditLog", { action: "stripe_webhook_retry", actorId: admin._id, source: "dashboard", reason: args.eventId, createdAt: Date.now() });
} });
