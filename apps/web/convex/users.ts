import type { UserJSON } from "@clerk/backend";
import { v, type Validator } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { provisionFirstSuperAdmin } from "./lib/provisioning";
import { PUBLISHED_POLICY_PAIR, currentPolicyStatus as readCurrentPolicyStatus, recordPolicyAcceptance } from "./lib/policyConsent";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type QueryCtx,
} from "./_generated/server";
import {
  getCurrentUser,
  isAdmin as isActiveAdmin,
  requireCurrentUser,
  requireAdmin,
  requireSuperAdmin,
} from "./lib/authorization";

function validClerkCreatedAt(value: unknown, now = Date.now()): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 946684800000 &&
    (value as number) <= now + 86400000;
}

export const current = query({
  args: {},
  handler: async (ctx) => {
    return await getCurrentUser(ctx);
  },
});

export const publishedPolicies = query({
  args: {},
  handler: async () => PUBLISHED_POLICY_PAIR,
});

export const currentPolicyStatus = query({
  args: {},
  handler: async (ctx) => readCurrentPolicyStatus(ctx),
});

export const acceptPolicies = mutation({
  args: { accepted: v.literal(true), termsVersion: v.string(), privacyVersion: v.string() },
  handler: async (ctx, acceptance) => recordPolicyAcceptance(ctx, acceptance),
});

export const policyAcceptanceHistory = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const user = await requireCurrentUser(ctx);
    return await ctx.db.query("policyAcceptances")
      .withIndex("by_user", q => q.eq("userId", user._id))
      .order("desc").paginate({ ...paginationOpts, numItems: Math.min(50, paginationOpts.numItems) });
  },
});

// A mutation makes each authorized support read and its audit entry atomic.
export const inspectPolicyAcceptanceHistory = mutation({
  args: { userId: v.id("users"), reason: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { userId, reason, paginationOpts }) => {
    const actor = await requireAdmin(ctx);
    const detail = reason.trim();
    if (detail.length < 10 || detail.length > 500) throw new Error("A support reason of 10–500 characters is required");
    const history = await ctx.db.query("policyAcceptances")
      .withIndex("by_user", q => q.eq("userId", userId))
      .order("desc").paginate({ ...paginationOpts, numItems: Math.min(50, paginationOpts.numItems) });
    await ctx.db.insert("adminAuditLog", {
      actorId: actor._id, targetUserId: userId, action: "policy_acceptance_read",
      source: "support", reason: detail, createdAt: Date.now(),
    });
    return history;
  },
});

// Only deployment operators can invoke internal functions. This allowlist is
// temporary and must be removed immediately after the first administrator exists.
export const bootstrapSuperAdmin = internalMutation({
  args: { clerkUserId: v.string(), expectedEmail: v.string(), reason: v.string() },
  handler: async (ctx, args) => provisionFirstSuperAdmin(ctx, args, process.env),
});

export const upsertFromClerk = internalMutation({
  args: { data: v.any() as Validator<UserJSON> }, // no runtime validation, trust Clerk
  async handler(ctx, { data }) {
    const email = data.email_addresses?.find(address => address.id === data.primary_email_address_id);
    const phone = data.phone_numbers?.find(number => number.id === data.primary_phone_number_id);
    const now = Date.now();
    // This is Clerk's signed account-creation time, not webhook delivery time.
    // A missing or malformed value must remain unknown for the future signup
    // consent cohort rather than silently treating a legacy account as new.
    const clerkCreatedAt = validClerkCreatedAt(data.created_at, now)
      ? data.created_at : undefined;
    const userAttributes = {
      name: `${data.first_name || ""} ${data.last_name || ""}`.trim() || "User",
      externalId: data.id,
      email: email?.email_address || "",
      emailVerified: email?.verification?.status === "verified",
      phone: phone?.phone_number,
      phoneVerified: phone?.verification?.status === "verified",
      role: "user" as const, // Default role for new users
      createdAt: now,
      clerkCreatedAt,
    };

    const user = await userByExternalId(ctx, data.id);
    if (user?.deletedAt !== undefined) {
      // Clerk webhooks may be delivered out of order. A deleted account must
      // never be recreated by a delayed user.updated event.
      return;
    }
    if (user === null) {
      await ctx.db.insert("users", userAttributes);
    } else {
      await ctx.db.patch(user._id, {
        name: userAttributes.name,
        email: userAttributes.email,
        emailVerified: userAttributes.emailVerified,
        phone: userAttributes.phone,
        phoneVerified: userAttributes.phoneVerified,
        // Backfill from a later signed callback, but never rewrite an already
        // recorded Clerk creation time.
        ...(user.clerkCreatedAt === undefined && clerkCreatedAt !== undefined
          ? { clerkCreatedAt } : {}),
      });
    }
  },
});

// Deployment operators use this paginated audit before setting the signup
// consent cutover. Only account references leave the query; profile data does
// not. A missing Clerk timestamp is never treated as a legacy exemption.
export const consentBackfillAudit = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    if (!Number.isInteger(paginationOpts.numItems) || paginationOpts.numItems < 1) throw new Error("Invalid page size");
    const page = await ctx.db.query("users").paginate({ ...paginationOpts, numItems: Math.min(50, paginationOpts.numItems) });
    return { ...page, page: page.page.filter(user => user.deletedAt === undefined && user.clerkCreatedAt === undefined)
      .map(user => ({ userId: user._id, clerkUserId: user.externalId })) };
  },
});

export const consentBackfillCandidates = internalQuery({
  args: { userIds: v.array(v.id("users")) },
  handler: async (ctx, { userIds }) => {
    if (userIds.length < 1 || userIds.length > 10 || new Set(userIds).size !== userIds.length) throw new Error("Choose 1–10 distinct users");
    const rows = await Promise.all(userIds.map(id => ctx.db.get(id)));
    return rows.map(row => row && row.deletedAt === undefined && row.clerkCreatedAt === undefined
      ? { userId: row._id, clerkUserId: row.externalId } : null);
  },
});

export const applyClerkCreationBackfill = internalMutation({
  args: { userId: v.id("users"), clerkUserId: v.string(), clerkCreatedAt: v.number() },
  handler: async (ctx, { userId, clerkUserId, clerkCreatedAt }) => {
    if (!validClerkCreatedAt(clerkCreatedAt)) throw new Error("Invalid Clerk creation time");
    const row = await ctx.db.get(userId);
    if (!row || row.deletedAt !== undefined || row.externalId !== clerkUserId) return "skipped" as const;
    if (row.clerkCreatedAt !== undefined) return "already_recorded" as const;
    await ctx.db.patch(userId, { clerkCreatedAt });
    return "recorded" as const;
  },
});

// Manual, bounded operation only. Never calls upsertFromClerk, which would
// overwrite profile or verification fields while repairing a timestamp.
export const backfillClerkCreationTimes = internalAction({
  args: { userIds: v.array(v.id("users")) },
  handler: async (ctx, { userIds }): Promise<{ recorded: number; skipped: number; unresolved: string[] }> => {
    if (userIds.length < 1 || userIds.length > 10 || new Set(userIds).size !== userIds.length) throw new Error("Choose 1–10 distinct users");
    const secret = process.env.CLERK_SECRET_KEY;
    if (!secret) throw new Error("CLERK_SECRET_KEY is required for consent backfill");
    const candidates = await ctx.runQuery(internal.users.consentBackfillCandidates, { userIds });
    let recorded = 0, skipped = 0;
    const unresolved: string[] = [];
    for (const candidate of candidates) {
      if (!candidate) { skipped++; continue; }
      const response = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(candidate.clerkUserId)}`, {
        headers: { Authorization: `Bearer ${secret}` },
      });
      if (response.status === 404) { unresolved.push(candidate.userId); continue; }
      if (!response.ok) throw new Error(`Clerk consent backfill lookup failed (${response.status})`);
      const clerkUser = await response.json() as { id?: unknown; created_at?: unknown };
      if (clerkUser.id !== candidate.clerkUserId || !validClerkCreatedAt(clerkUser.created_at)) {
        unresolved.push(candidate.userId);
        continue;
      }
      const result = await ctx.runMutation(internal.users.applyClerkCreationBackfill, {
        userId: candidate.userId, clerkUserId: candidate.clerkUserId, clerkCreatedAt: clerkUser.created_at,
      });
      if (result === "recorded") recorded++;
      else skipped++;
    }
    return { recorded, skipped, unresolved };
  },
});

// Use only while a restored deployment is private. A snapshot can predate a
// Clerk deletion and therefore lose the Convex tombstone that hides content.
// This audit never changes account state; operators review confirmed absences
// before replaying deletion and cleanup on the isolated restore target.
export const restoredAccountAuditPage = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    if (!Number.isInteger(paginationOpts.numItems) || paginationOpts.numItems < 1)
      throw new Error("Invalid page size");
    const page = await ctx.db.query("users").paginate({ ...paginationOpts, numItems: Math.min(10, paginationOpts.numItems) });
    return { ...page, page: page.page.map(user => ({
      userId: user._id, clerkUserId: user.externalId, tombstoned: user.deletedAt !== undefined,
    })) };
  },
});

export const auditRestoredAccounts = internalAction({
  args: { expectedClerkInstanceId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { expectedClerkInstanceId, paginationOpts }): Promise<{
    present: number; missing: { userId: Id<"users">; clerkUserId: string }[];
    tombstoned: { userId: Id<"users">; clerkUserId: string }[];
    scanned: number; isDone: boolean; continueCursor: string;
  }> => {
    if (!/^ins_[A-Za-z0-9]+$/.test(expectedClerkInstanceId))
      throw new Error("A pre-incident Clerk instance ID is required");
    const secret = process.env.CLERK_SECRET_KEY;
    if (!secret) throw new Error("CLERK_SECRET_KEY is required for restore audit");
    const headers = { Authorization: `Bearer ${secret}` };
    const instanceResponse = await fetch("https://api.clerk.com/v1/instance", { headers });
    if (!instanceResponse.ok) throw new Error(`Clerk instance lookup failed (${instanceResponse.status})`);
    const instance = await instanceResponse.json() as { id?: unknown };
    if (instance.id !== expectedClerkInstanceId) throw new Error("Clerk instance does not match the pre-incident record");

    const page = await ctx.runQuery(internal.users.restoredAccountAuditPage, { paginationOpts });
    const missing: { userId: Id<"users">; clerkUserId: string }[] = [];
    const tombstoned: { userId: Id<"users">; clerkUserId: string }[] = [];
    let present = 0;
    for (const user of page.page) {
      if (user.tombstoned) {
        tombstoned.push({ userId: user.userId, clerkUserId: user.clerkUserId });
        continue;
      }
      const response = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(user.clerkUserId)}`, { headers });
      if (response.status === 404) {
        const error = await response.json() as { errors?: { code?: unknown }[] };
        if (error.errors?.some(item => item.code === "resource_not_found")) {
          missing.push({ userId: user.userId, clerkUserId: user.clerkUserId });
          continue;
        }
      }
      if (!response.ok) throw new Error(`Clerk user lookup failed (${response.status})`);
      const clerkUser = await response.json() as { id?: unknown };
      if (clerkUser.id !== user.clerkUserId) throw new Error("Clerk user identity mismatch");
      present++;
    }
    return { present, missing, tombstoned, scanned: page.page.length,
      isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

export const deleteFromClerk = internalMutation({
  args: { clerkUserId: v.string() },
  async handler(ctx, { clerkUserId }) {
    const user = await userByExternalId(ctx, clerkUserId);
    if (!user) {
      // A deletion may arrive before Clerk's create/update delivery. Retain a
      // minimal tombstone keyed by the Clerk ID so late events cannot revive it.
      await ctx.db.insert("users", { externalId: clerkUserId, deletedAt: Date.now(),
        name: "Deleted account", email: "", emailVerified: false, phoneVerified: false,
        role: "user", createdAt: Date.now() });
      return;
    }
    if (user.deletedAt !== undefined) {
      if (user.suspendedAt !== undefined || user.suspensionReason !== undefined)
        await ctx.db.patch(user._id, { suspendedAt: undefined, suspensionReason: undefined });
      await ctx.scheduler.runAfter(0, internal.accountDeletion.cleanup, { userId: user._id, phase: "vehicles", cursor: null });
      return;
    }
    const deletedAt = Date.now();
    // Keep a stable internal participant ID for authorized read-only history.
    // All public reads treat this tombstone as absent.
    await ctx.db.patch(user._id, {
      deletedAt, name: "Deleted account", email: "", phone: undefined,
      emailVerified: false, phoneVerified: false, role: "user", notificationPreferences: undefined,
      clerkCreatedAt: undefined, suspendedAt: undefined, suspensionReason: undefined,
    });
    await ctx.scheduler.runAfter(0, internal.accountDeletion.cleanup, { userId: user._id, phase: "vehicles", cursor: null });
  },
});

export const updateUserRole = mutation({
  args: {
    externalId: v.string(),
    role: v.union(
      v.literal("user"),
      v.literal("admin"),
      v.literal("superAdmin")
    ),
  },
  handler: async (ctx, args) => {
    const actor = await requireSuperAdmin(ctx);
    const user = await userByExternalId(ctx, args.externalId);

    if (!user) {
      throw new Error("User not found");
    }
    if (actor._id === user._id && args.role !== "superAdmin") {
      throw new Error("You cannot remove your own super administrator role");
    }

    await ctx.db.patch(user._id, { role: args.role });
    await ctx.db.insert("adminAuditLog", { action: "role_changed", actorId: actor._id, targetUserId: user._id, source: "admin", reason: `Role changed to ${args.role}`, createdAt: Date.now() });
  },
});

export const isAdmin = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    return user !== null && isActiveAdmin(user);
  },
});

export const isSuperAdmin = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    return user?.suspendedAt === undefined && user?.role === "superAdmin";
  },
});

export const getUserRole = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    return user?.role || "user";
  },
});

export const getUserById = query({
  args: { id: v.id("users") },
  handler: async (ctx, { id }) => {
    const user = await ctx.db.get(id);
    if (!user || user.deletedAt !== undefined) return null;
    const identity = user ? await ctx.db.query("identityReviews").withIndex("by_user", q => q.eq("userId", user._id)).unique() : null;
    return user
      ? { _id: user._id, name: user.name, createdAt: user.createdAt, emailVerified: !!user.emailVerified, phoneVerified: !!user.phoneVerified, identityVerified: identity?.status === "verified" }
      : null;
  },
});

export async function getCurrentUserOrThrow(ctx: QueryCtx) {
  return await requireCurrentUser(ctx);
}

async function userByExternalId(ctx: QueryCtx, externalId: string) {
  return await ctx.db
    .query("users")
    .withIndex("byExternalId", (q) => q.eq("externalId", externalId))
    .unique();
}
