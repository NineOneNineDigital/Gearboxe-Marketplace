import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query, internalMutation } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { onOfferListingTransition } from "./lib/offerListing";
import { currentEvidence, documentRequired, listingReview, rememberReviewTriggers, reviewCleared, reviewTriggers } from "./lib/ownershipReview";
import type { Doc, Id } from "./_generated/dataModel";
import { getCurrentUser, requireAdmin, requireCurrentUser } from "./lib/authorization";
import { consumeRateLimit } from "./lib/trustGuards";
import { DOCUMENT_RETENTION_MS, suspiciousIndicators, trustReason, trustText } from "./lib/trustPolicy";
import { assertRevision, assertSubmitReady, listingRevision, nextRevision } from "./lib/listingLifecycle";
import { notifySeller, notifyListingFollowers } from "./notifications";
import { syncDiscovery } from "./lib/discoveryIndex";
import { isRecordHeld } from "./lib/retentionHolds";
import { requireMarketplaceConsent } from "./lib/policyConsent";
async function supportUser(ctx: QueryCtx | MutationCtx) {
  const user = await getCurrentUser(ctx);
  if (!user)
    throw new Error("Authentication required");
  return user;
}
async function audit(ctx: MutationCtx, actorId: Id<"users">, action: string, reason: string, target: {
  targetUserId?: Id<"users">;
  vehicleId?: Id<"vehicles">;
  wantedRequestId?: Id<"wantedRequests">;
  reportId?: Id<"trustReports">;
} = {}) {
  await ctx.db.insert("adminAuditLog", {
    actorId, action, reason, source: "moderation", createdAt: Date.now(), ...target
  });
}

async function archiveIdentityDecision(ctx: MutationCtx, review: Doc<"identityReviews">, supersededAt: number) {
  if (review.status === "pending" || review.status === "cancelled") return;
  await ctx.db.insert("identityReviewHistory", {
    userId: review.userId, sourceReviewId: review._id, status: review.status,
    createdAt: review.createdAt, updatedAt: review.updatedAt,
    reviewerId: review.reviewerId, reason: review.reason, supersededAt,
  });
}
async function changeListingStatus(ctx: MutationCtx, vehicle: import("./_generated/dataModel").Doc<"vehicles">, actorId: Id<"users">, status: "archived" | "pending", reason: string) {
  await onOfferListingTransition(ctx, vehicle, status, { moderation: actorId !== vehicle.userId });
  const entry = {
    fromStatus: vehicle.status, toStatus: status, reason, actorId, createdAt: Date.now()
  };
  await ctx.db.patch(vehicle._id, {
    status, moderationRemovedAt: status === "archived" ? Date.now() : undefined, moderationReason: reason, updatedAt: nextRevision(vehicle), moderationHistory: [...(vehicle.moderationHistory ?? []), entry]
  });
  if (status === "pending") await rememberReviewTriggers(ctx, (await ctx.db.get(vehicle._id))!);
  await ctx.db.insert("vehicleModerationLog", { vehicleId: vehicle._id, ...entry });
  await notifySeller(ctx, vehicle.userId, vehicle._id, "moderation", `Your listing was ${status === "archived" ? "taken down" : "returned for review"}. Reason: ${reason}. Visit Safety & support to appeal.`);
  await notifyListingFollowers(ctx, vehicle._id, status, entry.createdAt);
  await syncDiscovery(ctx, vehicle._id);
}
const reportArgs = { reason: v.string(), details: v.string() };

export const reportListing = mutation({
  args: { vehicleId: v.id("vehicles"), ...reportArgs },
  handler: async (ctx, args) => {
    const user = await requireCurrentUser(ctx);
    const vehicle = await ctx.db.get(args.vehicleId);
    if (!vehicle || vehicle.userId === user._id || !["active", "approved", "reserved", "sold"].includes(vehicle.status))
      throw new Error("Listing unavailable");
    await consumeRateLimit(ctx, user._id, "report");
    return ctx.db.insert("trustReports", {
      reporterId: user._id, targetUserId: vehicle.userId, vehicleId: vehicle._id, reason: trustReason(args.reason), details: trustText(args.details, "Report details"), status: "open", createdAt: Date.now(), updatedAt: Date.now()
    });
  }
});

export const reportUser = mutation({
  args: { targetUserId: v.id("users"), ...reportArgs },
  handler: async (ctx, args) => {
    const user = await requireCurrentUser(ctx);
    if (args.targetUserId === user._id || !await ctx.db.get(args.targetUserId))
      throw new Error("Choose another existing user");
    await consumeRateLimit(ctx, user._id, "report");
    return ctx.db.insert("trustReports", {
      reporterId: user._id, targetUserId: args.targetUserId, reason: trustReason(args.reason), details: trustText(args.details, "Report details"), status: "open", createdAt: Date.now(), updatedAt: Date.now()
    });
  }
});

export const setBlock = mutation({
  args: { targetUserId: v.id("users"), blocked: v.boolean() },
  handler: async (ctx, args) => {
    const user = await supportUser(ctx);
    if (args.targetUserId === user._id || !await ctx.db.get(args.targetUserId))
      throw new Error("Choose another existing user");
    const existing = await ctx.db.query("userBlocks").withIndex("by_pair", q => q.eq("userId", user._id).eq("blockedUserId", args.targetUserId)).unique();
    if (args.blocked && !existing)
      await ctx.db.insert("userBlocks", {
        userId: user._id, blockedUserId: args.targetUserId, createdAt: Date.now()
      });
    if (!args.blocked && existing)
      await ctx.db.delete(existing._id);
  }
});

export const attestOwnership = mutation({
  args: { vehicleId: v.id("vehicles"), role: v.union(v.literal("owner"), v.literal("authorized")) },
  handler: async (ctx, args) => {
    const user = await requireMarketplaceConsent(ctx);
    const vehicle = await ctx.db.get(args.vehicleId);
    if (!vehicle || vehicle.userId !== user._id)
      throw new Error("Listing unavailable");
    if (vehicle.ownershipRole === args.role && vehicle.ownershipAttestedAt) return;
    const published = ["active", "approved", "reserved"].includes(vehicle.status);
    if (!published && !["draft", "rejected", "pending", "archived"].includes(vehicle.status)) throw new Error("Reopen this listing before changing its ownership declaration");
    await ctx.db.patch(vehicle._id, { ownershipAttestedAt: Date.now(), ownershipRole: args.role, updatedAt: nextRevision(vehicle) });
    if (args.role === "authorized") await rememberReviewTriggers(ctx, { ...vehicle, ownershipRole: args.role });
    if (published) await changeListingStatus(ctx, vehicle, user._id, "pending", "Seller updated the ownership declaration. Independent review is required.");
  }
});

const manualReviewTrigger = v.union(v.literal("ambiguous_ownership"), v.literal("vin_identity"),
  v.literal("fraud_report"), v.literal("repeat_activity"), v.literal("title"), v.literal("lien"));

export const getListingReview = query({
  args: { vehicleId: v.id("vehicles") },
  handler: async (ctx, { vehicleId }) => {
    await requireAdmin(ctx);
    const vehicle = await ctx.db.get(vehicleId);
    if (!vehicle) throw new Error("Listing unavailable");
    const row = await listingReview(ctx, vehicleId);
    const triggers = reviewTriggers(vehicle, row);
    const documents = await ctx.db.query("ownershipDocuments").withIndex("by_vehicle", q => q.eq("vehicleId", vehicleId)).order("desc").take(50);
    return { revision: listingRevision(vehicle), triggers, requiresDocument: documentRequired(triggers, row),
      cleared: await reviewCleared(ctx, vehicle, row), request: row?.request ?? null, ownershipRole: vehicle.ownershipRole ?? null,
      documents: documents.filter(doc => doc.userId === vehicle.userId && doc.expiresAt > Date.now()).map(doc => ({ id: doc._id, status: doc.status, expiresAt: doc.expiresAt })) };
  },
});

export const getMyListingReview = query({
  args: { vehicleId: v.id("vehicles") },
  handler: async (ctx, { vehicleId }) => {
    const user = await supportUser(ctx);
    const vehicle = await ctx.db.get(vehicleId);
    if (!vehicle || vehicle.userId !== user._id) throw new Error("Listing unavailable");
    const row = await listingReview(ctx, vehicleId);
    const needsAction = ["draft", "rejected", "pending"].includes(vehicle.status) && !await reviewCleared(ctx, vehicle, row);
    return { request: needsAction ? row?.request ?? null : null, requiresDocument: needsAction && documentRequired(reviewTriggers(vehicle, row), row) };
  },
});

export const requestListingEvidence = mutation({
  args: { vehicleId: v.id("vehicles"), expectedRevision: v.number(), trigger: manualReviewTrigger, reason: v.string() },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const vehicle = await ctx.db.get(args.vehicleId);
    if (!vehicle || vehicle.userId === admin._id) throw new Error("An independent moderator is required");
    if (!["pending", "active", "approved", "reserved"].includes(vehicle.status)) throw new Error("Choose a submitted or published listing");
    assertRevision(vehicle, args.expectedRevision);
    const request = trustText(args.reason, "Seller instructions", 1000);
    const row = await listingReview(ctx, vehicle._id);
    const triggers = [...new Set([...reviewTriggers(vehicle, row), args.trigger])];
    const update = { triggers, request, clearedRevision: undefined, reviewerId: undefined, reason: undefined, documentId: undefined };
    if (row) await ctx.db.patch(row._id, update);
    else await ctx.db.insert("ownershipReviewCases", { vehicleId: vehicle._id, triggers, request });
    await changeListingStatus(ctx, vehicle, admin._id, "pending", "Private evidence requested. Open Trust & safety, select this listing, and review the requested next step.");
    await audit(ctx, admin._id, "listing_evidence_requested", `${args.trigger}: ${request}`, { vehicleId: vehicle._id, targetUserId: vehicle.userId });
  },
});

export const resolveListingReview = mutation({
  args: { vehicleId: v.id("vehicles"), expectedRevision: v.number(), reason: v.string(), documentId: v.optional(v.id("ownershipDocuments")) },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const vehicle = await ctx.db.get(args.vehicleId);
    if (!vehicle || vehicle.userId === admin._id) throw new Error("An independent moderator is required");
    if (vehicle.status !== "pending") throw new Error("Only pending listings can be cleared for publication");
    assertRevision(vehicle, args.expectedRevision);
    const reason = trustText(args.reason, "Enhanced review decision", 1000);
    if (!vehicle.ownershipAttestedAt || !vehicle.ownershipRole) throw new Error("Ask the seller to declare ownership or authority");
    if (vehicle.lienStatus === "uncertain") throw new Error("The seller must clarify the lien before review can be resolved");
    if (vehicle.lienStatus === "outstanding" && !vehicle.lienPayoffPlan?.trim()) throw new Error("A payoff and transfer plan is required");
    const row = await listingReview(ctx, vehicle._id);
    const triggers = reviewTriggers(vehicle, row);
    if (!triggers.length) throw new Error("No enhanced review is required");
    if (args.documentId || documentRequired(triggers, row)) {
      const document = args.documentId ? await ctx.db.get(args.documentId) : null;
      if (!currentEvidence(vehicle, document)) throw new Error("Select verified, unexpired private evidence for this vehicle");
    }
    const decision = { triggers, clearedRevision: listingRevision(vehicle), reviewerId: admin._id, reason, documentId: args.documentId };
    if (row) await ctx.db.patch(row._id, decision);
    else await ctx.db.insert("ownershipReviewCases", { vehicleId: vehicle._id, ...decision });
    await audit(ctx, admin._id, "listing_enhanced_review_cleared",
      `Revision ${decision.clearedRevision}; ${triggers.join(", ")}; evidence ${args.documentId ?? "not required"}: ${reason}`,
      { vehicleId: vehicle._id, targetUserId: vehicle.userId });
  },
});

export const getMySafety = query({
  args: {},
  handler: async (ctx) => {
    const user = await supportUser(ctx);
    const [blocks, reports, appeals, documents, identity] = await Promise.all([
      ctx.db.query("userBlocks").withIndex("by_user", q => q.eq("userId", user._id)).collect(),
      ctx.db.query("trustReports").withIndex("by_reporter", q => q.eq("reporterId", user._id)).collect(),
      ctx.db.query("trustAppeals").withIndex("by_user", q => q.eq("userId", user._id)).collect(),
      ctx.db.query("ownershipDocuments").withIndex("by_user", q => q.eq("userId", user._id)).collect(),
      ctx.db.query("identityReviews").withIndex("by_user", q => q.eq("userId", user._id)).unique(),
    ]);
    return {
      user: {
        emailVerified: !!user.emailVerified, phoneVerified: !!user.phoneVerified, suspendedAt: user.suspendedAt, suspensionReason: user.suspensionReason
      },
      blocks: await Promise.all(blocks.map(async (block) => ({ ...block, name: (await ctx.db.get(block.blockedUserId))?.name ?? "Deleted account" }))), reports, appeals,
      documents: documents.map(({ storageId: _storageId, ...document }) => { void _storageId; return document; }), identity
    };
  }
});

export const requestIdentityReview = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await requireCurrentUser(ctx);
    const existing = await ctx.db.query("identityReviews").withIndex("by_user", q => q.eq("userId", user._id)).unique();
    if (existing && existing.status !== "rejected")
      return existing._id;
    await consumeRateLimit(ctx, user._id, "support");
    if (existing) {
      const now = Date.now();
      await archiveIdentityDecision(ctx, existing, now);
      await ctx.db.patch(existing._id, {
        status: "pending", updatedAt: now, reviewerId: undefined, reason: undefined
      });
      return existing._id;
    }
    return ctx.db.insert("identityReviews", {
      userId: user._id, status: "pending", createdAt: Date.now(), updatedAt: Date.now()
    });
  }
});

export const submitAppeal = mutation({
  args: { reportId: v.optional(v.id("trustReports")), message: v.string() },
  handler: async (ctx, args) => {
    const user = await supportUser(ctx);
    if (args.reportId) {
      const report = await ctx.db.get(args.reportId);
      if (!report || (report.targetUserId !== user._id && report.reporterId !== user._id))
        throw new Error("Case unavailable");
    }
    await consumeRateLimit(ctx, user._id, "support");
    return ctx.db.insert("trustAppeals", {
      userId: user._id, reportId: args.reportId, message: trustText(args.message, "Appeal or support message"), status: "open", createdAt: Date.now(), updatedAt: Date.now()
    });
  }
});

export const adminQueue = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const [reportGroups, appealGroups, documents, identities] = await Promise.all([
      Promise.all((["escalated", "open", "reviewing"] as const).map(status =>
        ctx.db.query("trustReports")
          .withIndex("by_status", q => q.eq("status", status))
          .order("asc").take(100))),
      Promise.all((["open", "reviewing"] as const).map(status =>
        ctx.db.query("trustAppeals")
          .withIndex("by_status", q => q.eq("status", status))
          .order("asc").take(100))),
      ctx.db.query("ownershipDocuments").withIndex("by_status", q => q.eq("status", "pending")).order("asc").take(100),
      ctx.db.query("identityReviews").withIndex("by_status", q => q.eq("status", "pending")).order("asc").take(100),
    ]);
    const reports = await Promise.all(reportGroups.flat().map(async report => {
      const user = await ctx.db.get(report.targetUserId);
      const wanted = report.wantedRequestId ? await ctx.db.get(report.wantedRequestId) : null;
      // Three matching records suffice for the indicator; never load a target
      // account's entire reporting history for each queue row.
      const targetReports = await Promise.all((["open", "reviewing", "escalated"] as const).map(status =>
        ctx.db.query("trustReports").withIndex("by_target_status", q => q.eq("targetUserId", report.targetUserId).eq("status", status)).take(3)));
      return {
        ...report,
        wantedContext: wanted ? { title: wanted.title, status: wanted.status, area: wanted.area, maxBudget: wanted.maxBudget } : null,
        indicators: suspiciousIndicators({
          accountAgeMs: Date.now() - (user?.createdAt ?? Date.now()),
          openReports: targetReports.flat().length,
          emailVerified: user?.emailVerified,
          phoneVerified: user?.phoneVerified,
        }),
      };
    }));
    return {
      reports,
      appeals: appealGroups.flat(),
      documents: documents.map(({ storageId: _storageId, ...document }) => {
        void _storageId;
        return document;
      }),
      identities,
    };
  },
});

export const caseNotes = query({
  args: { reportId: v.id("trustReports") },
  handler: async (ctx, args) => { await requireAdmin(ctx); return ctx.db.query("trustNotes").withIndex("by_report", q => q.eq("reportId", args.reportId)).collect(); }
});

export const auditLog = query({
  args: {},
  handler: async (ctx) => { await requireAdmin(ctx); return ctx.db.query("adminAuditLog").order("desc").take(200); }
});

export const moderateReport = mutation({
  args: {
    reportId: v.id("trustReports"), status: v.union(v.literal("reviewing"), v.literal("resolved"), v.literal("dismissed"), v.literal("escalated")), reason: v.string(), note: v.string()
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const report = await ctx.db.get(args.reportId);
    if (!report)
      throw new Error("Case unavailable");
    const reason = trustReason(args.reason);
    const note = trustText(args.note, "Moderation note");
    const now = Date.now();
    const closed = args.status === "resolved" || args.status === "dismissed";
    // Notes and repeated submissions must not move an established retention
    // deadline. A reopened case receives a new deadline when it closes again.
    const resolvedAt = closed ? (report.status === args.status ? report.resolvedAt ?? now : now) : undefined;
    await ctx.db.patch(args.reportId, { status: args.status, updatedAt: now, resolvedAt });
    await ctx.db.insert("trustNotes", {
      reportId: args.reportId, adminId: admin._id, note, reason, createdAt: Date.now()
    });
    await audit(ctx, admin._id, `report_${args.status}`, reason, { reportId: args.reportId });
  }
});

export const setSuspension = mutation({
  args: {
    targetUserId: v.id("users"), suspended: v.boolean(), reason: v.string()
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const target = await ctx.db.get(args.targetUserId);
    const reason = trustReason(args.reason);
    if (!target || target.deletedAt !== undefined || target.role !== "user")
      throw new Error("Only regular user accounts can be suspended here");
    await ctx.db.patch(target._id, {
      suspendedAt: args.suspended ? Date.now() : undefined, suspensionReason: args.suspended ? reason : undefined
    });
    if (args.suspended)
      for (const vehicle of await ctx.db.query("vehicles").withIndex("by_user", q => q.eq("userId", target._id)).collect())
        if (["active", "approved", "pending", "reserved"].includes(vehicle.status)) {
          await changeListingStatus(ctx, vehicle, admin._id, "archived", reason);
          await audit(ctx, admin._id, "suspension_listing_takedown", reason, { targetUserId: target._id, vehicleId: vehicle._id });
        }
    if (args.suspended)
      for (const request of await ctx.db.query("wantedRequests").withIndex("by_user_created", q => q.eq("userId", target._id)).collect())
        if (request.status === "active") {
          const now = Date.now();
          await ctx.db.patch(request._id, { status: "removed", removedAt: now, moderationReason: reason, updatedAt: now });
          await audit(ctx, admin._id, "suspension_wanted_takedown", reason, { targetUserId: target._id, wantedRequestId: request._id });
        }
    await audit(ctx, admin._id, args.suspended ? "user_suspended" : "user_reinstated", reason, { targetUserId: target._id });
  }
});

export const takedownListing = mutation({
  args: { vehicleId: v.id("vehicles"), reason: v.string() },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const vehicle = await ctx.db.get(args.vehicleId);
    if (!vehicle)
      throw new Error("Listing unavailable");
    const reason = trustReason(args.reason);
    await changeListingStatus(ctx, vehicle, admin._id, "archived", reason);
    await audit(ctx, admin._id, "listing_takedown", reason, { vehicleId: vehicle._id, targetUserId: vehicle.userId });
  }
});

export const resolveAppeal = mutation({
  args: { appealId: v.id("trustAppeals"), response: v.string() },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const appeal = await ctx.db.get(args.appealId);
    if (!appeal)
      throw new Error("Appeal unavailable");
    const response = trustText(args.response, "Support response");
    const now = Date.now();
    const resolvedAt = appeal.status === "resolved" ? appeal.resolvedAt ?? now : now;
    await ctx.db.patch(appeal._id, {
      status: "resolved", response, updatedAt: now,
      resolvedAt,
    });
    if (appeal.reportId) {
      const report = await ctx.db.get(appeal.reportId);
      if (report && (report.status === "resolved" || report.status === "dismissed") &&
          (report.resolvedAt === undefined || report.resolvedAt < resolvedAt)) {
        // Keep final case closure after the appeal itself is eventually purged.
        await ctx.db.patch(report._id, { resolvedAt });
      }
    }
    await audit(ctx, admin._id, "appeal_resolved", "Support response issued", { targetUserId: appeal.userId, reportId: appeal.reportId });
  }
});

export const reviewIdentity = mutation({
  args: {
    reviewId: v.id("identityReviews"), verified: v.boolean(), reason: v.string()
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const review = await ctx.db.get(args.reviewId);
    const target = review ? await ctx.db.get(review.userId) : null;
    if (!review || review.status === "cancelled" || !target || target.deletedAt !== undefined)
      throw new Error("Review unavailable");
    const reason = trustText(args.reason, "Review reason");
    const status = args.verified ? "verified" : "rejected";
    if (review.status === status && review.reason === reason) return;
    const now = Date.now();
    await archiveIdentityDecision(ctx, review, now);
    await ctx.db.patch(review._id, {
      status, reviewerId: admin._id, reason, updatedAt: now
    });
    await audit(ctx, admin._id, "identity_reviewed", args.verified ? "verified" : "rejected", { targetUserId: review.userId });
  }
});

export const reviewDocument = mutation({
  args: {
    documentId: v.id("ownershipDocuments"), verified: v.boolean(), reason: v.string()
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const document = await ctx.db.get(args.documentId);
    const target = document ? await ctx.db.get(document.userId) : null;
    if (!document || document.status === "cancelled" || !target || target.deletedAt !== undefined ||
        document.userId === admin._id || document.expiresAt <= Date.now())
      throw new Error("Document unavailable");
    const reason = trustText(args.reason, "Review reason");
    const vehicle = document.vehicleId ? await ctx.db.get(document.vehicleId) : null;
    if (args.verified && document.vehicleId && (!vehicle?.vin || vehicle.userId !== document.userId || (document.vehicleVin && document.vehicleVin !== vehicle.vin))) {
      throw new Error("Review fresh evidence for the current vehicle VIN");
    }
    await ctx.db.patch(document._id, {
      vehicleVin: document.vehicleVin ?? (args.verified ? vehicle?.vin : undefined),
      status: args.verified ? "verified" : "rejected", reviewerId: admin._id, reason, reviewedAt: Date.now()
    });
    if (!args.verified && vehicle) {
      const row = await listingReview(ctx, vehicle._id);
      if (row?.documentId === document._id) {
        await ctx.db.patch(row._id, { request: `Provide replacement evidence. ${reason}`, documentId: undefined, clearedRevision: undefined, reason: undefined, reviewerId: undefined });
        if (["active", "approved", "reserved", "pending"].includes(vehicle.status)) {
          await changeListingStatus(ctx, vehicle, admin._id, "pending", "Previously accepted evidence needs replacement. Select this listing in Trust & safety.");
        }
      }
    }
    await audit(ctx, admin._id, "ownership_document_reviewed", `${args.verified ? "Verified" : "Rejected"} document ${document._id}: ${reason}`, { targetUserId: document.userId, vehicleId: document.vehicleId });
  }
});

export const createDocumentUpload = mutation({
  args: { vehicleId: v.optional(v.id("vehicles")) },
  handler: async (ctx, args) => {
    const user = await requireMarketplaceConsent(ctx);
    if (args.vehicleId) {
      const vehicle = await ctx.db.get(args.vehicleId);
      if (!vehicle || vehicle.userId !== user._id)
        throw new Error("Listing unavailable");
    }
    await consumeRateLimit(ctx, user._id, "document");
    const token = crypto.randomUUID();
    await ctx.db.insert("ownershipUploadLeases", {
      userId: user._id, vehicleId: args.vehicleId, token, used: false, expiresAt: Date.now() + 600000
    });
    return {
      token, uploadUrl: `${process.env.CONVEX_SITE_URL}/trust/document`, retentionDays: DOCUMENT_RETENTION_MS / 86400000
    };
  }
});

export const cleanupDocuments = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), before: v.optional(v.number()) },
  handler: async (ctx, { cursor, before }) => {
    const cutoff = before ?? Date.now();
    const expired = await ctx.db.query("ownershipDocuments").withIndex("by_expiry", q => q.lte("expiresAt", cutoff))
      .paginate({ cursor: cursor ?? null, numItems: 100 });
    for (const document of expired.page) {
      // A preservation hold does not restore ordinary access after expiry.
      if (await isRecordHeld(ctx, "ownershipDocuments", document._id)) continue;
      await ctx.storage.delete(document.storageId);
      await ctx.db.delete(document._id);
    }
    const leases = await ctx.db.query("ownershipUploadLeases").withIndex("by_expiry", q => q.lt("expiresAt", Date.now())).take(100);
    for (const lease of leases)
      await ctx.db.delete(lease._id);
    if (!expired.isDone) {
      await ctx.scheduler.runAfter(0, internal.trust.cleanupDocuments, { cursor: expired.continueCursor, before: cutoff });
    } else {
      if (leases.length === 100) await ctx.scheduler.runAfter(0, internal.trust.cleanupDocuments, {});
      await ctx.scheduler.runAfter(0, internal.trust.cleanupDocumentStorage, { cursor: null });
    }
  }
});

export const restoreListing = mutation({
  args: { vehicleId: v.id("vehicles"), reason: v.string() },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const vehicle = await ctx.db.get(args.vehicleId);
    if (!vehicle || vehicle.status !== "archived")
      throw new Error("Only archived listings can be restored for review");
    const reason = trustText(args.reason, "Restoration reason");
    await assertSubmitReady(ctx, vehicle);
    await changeListingStatus(ctx, vehicle, admin._id, "pending", reason);
    await audit(ctx, admin._id, "listing_restored_for_review", "Restored for moderation review", { vehicleId: vehicle._id, targetUserId: vehicle.userId });
  }
});

export const cleanupDocumentStorage = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.system.query("_storage").paginate({ cursor, numItems: 100 });
    for (const file of page.page) {
      if (!file.contentType?.endsWith("; gearboxe=ownership-document") || file._creationTime > Date.now() - 86400000)
        continue;
      const reference = await ctx.db.query("ownershipDocuments").withIndex("by_storage", q => q.eq("storageId", file._id)).first();
      if (!reference)
        await ctx.storage.delete(file._id);
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.trust.cleanupDocumentStorage, { cursor: page.continueCursor });
  }
});
