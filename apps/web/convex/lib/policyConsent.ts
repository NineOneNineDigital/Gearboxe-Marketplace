import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { getCurrentUser, requireCurrentUser } from "./authorization";

export type PublishedPolicyPair = Readonly<{
  termsVersion: string;
  privacyVersion: string;
  termsEffectiveAt: number;
  privacyEffectiveAt: number;
  termsUrl: string;
  privacyUrl: string;
}>;

// GBXMRKT-2 has no approved, effective policies. Do not use development drafts
// or an environment flag here. Activation needs reviewed immutable policy URLs,
// founder approval, signup integration and marketplace enforcement together.
export const PUBLISHED_POLICY_PAIR: PublishedPolicyPair | null = null;

// Set with the first approved policy release, after legacy Clerk creation
// times are backfilled. This is the signup enforcement date, not a policy
// text's effective date. Both null values keep the unreleased gate disabled.
export const SIGNUP_CONSENT_CUTOVER_AT: number | null = null;

export type PolicyAcceptance = {
  accepted: boolean;
  termsVersion: string;
  privacyVersion: string;
};

// Null/null is the deliberately unreleased state. Once either value is set,
// both must be valid and the linked policies must already be effective.
export function availablePolicyPair(
  published: PublishedPolicyPair | null = PUBLISHED_POLICY_PAIR,
  cutoverAt: number | null = SIGNUP_CONSENT_CUTOVER_AT,
  now = Date.now(),
): PublishedPolicyPair | null {
  if (published === null && cutoverAt === null) return null;
  if (published === null || cutoverAt === null || !Number.isSafeInteger(cutoverAt) || cutoverAt <= 0) {
    throw new ConvexError("Marketplace policy consent is not configured");
  }
  if (!Number.isSafeInteger(published.termsEffectiveAt) || published.termsEffectiveAt <= 0 ||
    !Number.isSafeInteger(published.privacyEffectiveAt) || published.privacyEffectiveAt <= 0 ||
    published.termsEffectiveAt > now || published.privacyEffectiveAt > now) {
    throw new ConvexError("Approved marketplace policies are not available for acceptance");
  }
  return published;
}

// Gate only new marketplace creation and engagement mutations. Existing
// accounts created before the explicit cutover remain exempt; publication of
// later policy versions does not silently impose a re-consent rule. Safety,
// cancellation, deletion, and existing-obligation actions use the ordinary
// identity guard instead.
export async function requireMarketplaceConsent(
  ctx: MutationCtx,
  published: PublishedPolicyPair | null = PUBLISHED_POLICY_PAIR,
  cutoverAt: number | null = SIGNUP_CONSENT_CUTOVER_AT,
) {
  const user = await requireCurrentUser(ctx);
  if (availablePolicyPair(published, cutoverAt) === null) return user;
  if (user.clerkCreatedAt !== undefined && cutoverAt !== null && user.clerkCreatedAt < cutoverAt) return user;
  const accepted = await ctx.db.query("policyAcceptances")
    .withIndex("by_user", q => q.eq("userId", user._id)).first();
  if (!accepted) throw new ConvexError("Accept the marketplace Terms and Privacy Policy to continue");
  return user;
}

// Signup can complete before Clerk's webhook provisions the Convex user. This
// read exposes only the caller's acceptance state and never infers consent from
// the Clerk session or the old signup checkbox.
export async function currentPolicyStatus(
  ctx: QueryCtx,
  published: PublishedPolicyPair | null = PUBLISHED_POLICY_PAIR,
  cutoverAt: number | null = SIGNUP_CONSENT_CUTOVER_AT,
) {
  published = availablePolicyPair(published, cutoverAt);
  const user = await getCurrentUser(ctx);
  if (!published) return { published: null, provisioned: user !== null, accepted: false, exempt: false };
  if (!user) return { published, provisioned: false, accepted: false, exempt: false };
  const exempt = cutoverAt !== null && Number.isSafeInteger(cutoverAt) && cutoverAt > 0 &&
    user.clerkCreatedAt !== undefined && user.clerkCreatedAt < cutoverAt;
  const acceptance = await ctx.db.query("policyAcceptances")
    .withIndex("by_user_pair", q => q.eq("userId", user._id)
      .eq("termsVersion", published.termsVersion).eq("privacyVersion", published.privacyVersion))
    .unique();
  return { published, provisioned: true, accepted: acceptance !== null, exempt };
}

// The registry argument is for focused tests; public callers cannot supply it.
export async function recordPolicyAcceptance(
  ctx: MutationCtx,
  acceptance: PolicyAcceptance,
  published: PublishedPolicyPair | null = PUBLISHED_POLICY_PAIR,
  cutoverAt: number | null = SIGNUP_CONSENT_CUTOVER_AT,
) {
  const user = await requireCurrentUser(ctx);
  const now = Date.now();
  published = availablePolicyPair(published, cutoverAt, now);
  if (!published) {
    throw new ConvexError("Approved marketplace policies are not available for acceptance");
  }
  if (acceptance.accepted !== true) {
    throw new ConvexError("Explicit policy acceptance is required");
  }
  if (acceptance.termsVersion !== published.termsVersion || acceptance.privacyVersion !== published.privacyVersion) {
    throw new ConvexError("Marketplace policies changed. Read the current versions before accepting");
  }

  // Indexed read and insert share one Convex mutation transaction. Concurrent
  // attempts conflict and retry; the first acceptance timestamp stays intact.
  const existing = await ctx.db.query("policyAcceptances")
    .withIndex("by_user_pair", q => q.eq("userId", user._id)
      .eq("termsVersion", published.termsVersion).eq("privacyVersion", published.privacyVersion))
    .unique();
  if (existing) return existing._id;

  return await ctx.db.insert("policyAcceptances", {
    userId: user._id,
    clerkUserId: user.externalId,
    ...published,
    acceptedAt: now,
  });
}
