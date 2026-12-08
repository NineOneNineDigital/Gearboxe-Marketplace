import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import { optionalSpecificationFields, storedListingStatus, moderationEntry, decodedFields } from "./lib/vehicleSpecification";
import { retentionTables } from "./lib/retentionSchema";
import { offerTables } from "./lib/offerSchema";
import { discoveryFilters, discoverySort } from "./lib/discoveryPolicy";

const catalogFields = {
  vehicleId: v.id("vehicles"), makeKey: v.string(), modelKey: v.string(), state: v.string(),
  price: v.number(), year: v.number(), mileageMiles: v.number(), listedAt: v.number(), updatedAt: v.number(),
  searchWords: v.array(v.string()), latitude: v.optional(v.number()), longitude: v.optional(v.number()), sitemapShard: v.number(),
};

const notificationPreferences = v.object({ emailEnabled: v.boolean(), messages: v.boolean(), listings: v.boolean(), favorites: v.boolean(), events: v.boolean() });

export default defineSchema({
  ...offerTables,
  ...retentionTables,
  // Private append-only evidence; never copied into public user projections.
  policyAcceptances: defineTable({
    userId: v.id("users"), clerkUserId: v.string(),
    termsVersion: v.string(), privacyVersion: v.string(),
    termsEffectiveAt: v.number(), privacyEffectiveAt: v.number(),
    termsUrl: v.string(), privacyUrl: v.string(), acceptedAt: v.number(),
  }).index("by_user_pair", ["userId", "termsVersion", "privacyVersion"])
    .index("by_user", ["userId"]),
  eventStaff: defineTable({ eventId: v.id("events"), userId: v.id("users"), role: v.union(v.literal("checkin"), v.literal("manager")), assignedBy: v.id("users"), createdAt: v.number() }).index("by_event_user", ["eventId", "userId"]).index("by_user", ["userId"]).index("by_event", ["eventId"]),
  eventCheckinRequests: defineTable({ eventId: v.id("events"), registrationId: v.id("registrations"), actorId: v.id("users"), requestId: v.string(), expectedRevision: v.number(), resultRevision: v.number(), createdAt: v.number() }).index("by_actor_request", ["actorId", "requestId"]).index("by_registration", ["registrationId"]),
  eventIncidents: defineTable({ eventId: v.id("events"), registrationId: v.optional(v.id("registrations")), actorId: v.id("users"), reason: v.string(), severity: v.union(v.literal("low"), v.literal("medium"), v.literal("high"), v.literal("critical")), notes: v.string(), status: v.union(v.literal("open"), v.literal("escalated"), v.literal("resolved")), createdAt: v.number(), updatedAt: v.number(), resolvedAt: v.optional(v.number()), retentionReviewedAt: v.optional(v.number()) }).index("by_event", ["eventId"]).index("by_event_registration", ["eventId", "registrationId"]).index("by_registration", ["registrationId"]),
  eventWaitlist: defineTable({ eventId: v.id("events"), vehicleId: v.id("vehicles"), userId: v.id("users"), status: v.union(v.literal("waiting"), v.literal("offered"), v.literal("registered"), v.literal("left"), v.literal("ineligible"), v.literal("expired")), reservationId: v.optional(v.id("eventReservations")), offeredAt: v.optional(v.number()), createdAt: v.number(), updatedAt: v.number() }).index("by_event_status", ["eventId", "status", "createdAt"]).index("by_user", ["userId"]).index("by_event_vehicle", ["eventId", "vehicleId"]).index("by_status_updated", ["status", "updatedAt"]).index("by_user_status", ["userId", "status"]).index("by_reservation", ["reservationId"]),
  eventInventories: defineTable({ eventId: v.id("events"), held: v.number(), confirmed: v.number(), attended: v.optional(v.number()), attendanceInitializing: v.optional(v.boolean()), attendanceCursor: v.optional(v.string()), waiting: v.optional(v.number()), initializationStatus: v.optional(v.string()), migrationCursor: v.optional(v.string()) }).index("by_event", ["eventId"]),
  eventReservations: defineTable({ eventId: v.id("events"), vehicleId: v.id("vehicles"), userId: v.id("users"), status: v.string(), amount: v.number(), currency: v.string(), expiresAt: v.number(), createdAt: v.number(), updatedAt: v.number(), stripeSessionId: v.optional(v.string()), checkoutUrl: v.optional(v.string()), registrationId: v.optional(v.id("registrations")), lastError: v.optional(v.string()), stripeCustomerId: v.optional(v.string()), checkoutCreateAttemptAt: v.optional(v.number()), customerEmail: v.optional(v.string()), eventName: v.optional(v.string()), vehicleName: v.optional(v.string()), cancellationRequestedAt: v.optional(v.number()), nextReconcileAt: v.optional(v.number()), rulesSnapshot: v.optional(v.string()), rulesAcceptedAt: v.optional(v.number()), waitlistId: v.optional(v.id("eventWaitlist")), waitlistClaimedAt: v.optional(v.number()) }).index("by_event_vehicle", ["eventId", "vehicleId"]).index("by_user", ["userId"]).index("by_status_expiry", ["status", "expiresAt"]).index("by_session", ["stripeSessionId"]).index("by_status_cancel", ["status", "cancellationRequestedAt"]).index("by_user_status", ["userId", "status"]).index("by_status_reconcile", ["status", "nextReconcileAt"]).index("by_status_error", ["status", "lastError"]),
  eventPayments: defineTable({ reservationId: v.id("eventReservations"), eventId: v.id("events"), vehicleId: v.id("vehicles"), userId: v.id("users"), stripeSessionId: v.string(), stripePaymentId: v.string(), amount: v.number(), currency: v.string(), status: v.string(), finalTransactionAt: v.optional(v.number()), createdAt: v.number(), updatedAt: v.number(), stripeCustomerId: v.optional(v.string()), stripeChargeId: v.optional(v.string()), receiptUrl: v.optional(v.string()), registrationId: v.optional(v.id("registrations")), stripeRefundId: v.optional(v.string()), refundReason: v.optional(v.string()), refundStatus: v.optional(v.string()), refundAmount: v.optional(v.number()), refundGeneration: v.optional(v.number()), lastError: v.optional(v.string()), attempts: v.number(), nextAttemptAt: v.number(), leaseToken: v.optional(v.string()), leaseExpiresAt: v.optional(v.number()) }).index("by_payment", ["stripePaymentId"]).index("by_session", ["stripeSessionId"]).index("by_status_due", ["status", "nextAttemptAt"]).index("by_registration", ["registrationId"]).index("by_status_lease", ["status", "leaseExpiresAt"]).index("by_user", ["userId"]).index("by_status_error", ["status", "lastError"]).index("by_reservation", ["reservationId"]),
  stripeWebhookEvents: defineTable({ eventId: v.string(), type: v.string(), objectId: v.string(), status: v.string(), attempts: v.number(), nextAttemptAt: v.number(), createdAt: v.number(), updatedAt: v.number(), lastError: v.optional(v.string()) }).index("by_event", ["eventId"]).index("by_status_due", ["status", "nextAttemptAt"]).index("by_status_created", ["status", "createdAt"]),
  notifications: defineTable({ userId: v.id("users"), category: v.string(), kind: v.string(), message: v.string(), link: v.string(), dedupeKey: v.string(), vehicleId: v.optional(v.id("vehicles")), conversationId: v.optional(v.id("conversations")), registrationId: v.optional(v.id("registrations")), createdAt: v.number(), readAt: v.optional(v.number()) }).index("by_user", ["userId"]).index("by_dedupe", ["dedupeKey"]),
  emailOutbox: defineTable({ userId: v.id("users"), sourceUserId: v.optional(v.id("users")), conversationId: v.optional(v.id("conversations")), category: v.string(), eventKey: v.string(), subject: v.string(), message: v.string(), path: v.string(), status: v.string(), attempts: v.number(), nextAttemptAt: v.number(), createdAt: v.number(), updatedAt: v.number(), leaseToken: v.optional(v.string()), leaseExpiresAt: v.optional(v.number()), providerId: v.optional(v.string()), recipientEmail: v.optional(v.string()), lastError: v.optional(v.string()), unsubscribeToken: v.optional(v.string()) }).index("by_user", ["userId"]).index("by_event", ["eventKey"]).index("by_status_due", ["status", "nextAttemptAt"]).index("by_status_lease", ["status", "leaseExpiresAt"]).index("by_provider", ["providerId"]).index("by_unsubscribe", ["unsubscribeToken"]).index("by_updated", ["updatedAt"]).index("by_status_updated", ["status", "updatedAt"]),
  emailSuppressions: defineTable({ email: v.string(), reason: v.string(), createdAt: v.number() }).index("by_email", ["email"]),
  emailWebhookEvents: defineTable({ eventKey: v.string(), createdAt: v.number(), providerId: v.string(), type: v.string(), recipientEmail: v.optional(v.string()), permanentBounce: v.boolean() }).index("by_event", ["eventKey"]).index("by_provider", ["providerId"]).index("by_created", ["createdAt"]),
  ownershipUploadLeases: defineTable({ userId: v.id("users"), vehicleId: v.optional(v.id("vehicles")), token: v.string(), expiresAt: v.number(), used: v.boolean() }).index("by_user", ["userId"]).index("by_token", ["token"]).index("by_expiry", ["expiresAt"]),
  trustReports: defineTable({ reporterId: v.id("users"), targetUserId: v.id("users"), vehicleId: v.optional(v.id("vehicles")), wantedRequestId: v.optional(v.id("wantedRequests")), reason: v.string(), details: v.string(), status: v.union(v.literal("open"), v.literal("reviewing"), v.literal("resolved"), v.literal("dismissed"), v.literal("escalated")), createdAt: v.number(), updatedAt: v.number(), resolvedAt: v.optional(v.number()), retentionReviewedAt: v.optional(v.number()) }).index("by_reporter", ["reporterId"]).index("by_status", ["status"]).index("by_target", ["targetUserId"]).index("by_target_status", ["targetUserId", "status"]),
  wantedRequests: defineTable({
    userId: v.id("users"), title: v.string(), maxBudget: v.number(), zip: v.string(),
    area: v.string(), radiusMiles: v.optional(v.number()), make: v.optional(v.string()),
    model: v.optional(v.string()), yearMin: v.optional(v.number()), yearMax: v.optional(v.number()),
    maxMileage: v.optional(v.number()), transmission: v.optional(v.string()),
    details: v.optional(v.string()), status: v.union(v.literal("active"), v.literal("expired"), v.literal("closed"), v.literal("removed"), v.literal("deleted")),
    createdAt: v.number(), updatedAt: v.number(), expiresAt: v.number(), reminderAt: v.number(),
    remindedForExpiryAt: v.optional(v.number()), closedAt: v.optional(v.number()), removedAt: v.optional(v.number()), moderationReason: v.optional(v.string()), deletedAt: v.optional(v.number()),
  }).index("by_status_expiry", ["status", "expiresAt"])
    .index("by_status_reminder", ["status", "reminderAt"])
    .index("by_user_created", ["userId", "createdAt"]),
  wantedConversations: defineTable({
    requestId: v.id("wantedRequests"), buyerId: v.id("users"), sellerId: v.id("users"),
    requestSnapshot: v.object({ title: v.string(), maxBudget: v.number(), area: v.string(), radiusMiles: v.optional(v.number()), make: v.optional(v.string()), model: v.optional(v.string()), yearMin: v.optional(v.number()), yearMax: v.optional(v.number()), maxMileage: v.optional(v.number()), transmission: v.optional(v.string()), details: v.optional(v.string()) }),
    sellerVehicle: v.object({ year: v.number(), make: v.string(), model: v.string(), askingPrice: v.number(), mileage: v.number(), city: v.string(), state: v.string() }),
    lastMessageAt: v.number(), createdAt: v.number(), dismissedAt: v.optional(v.number()),
  }).index("by_request_seller", ["requestId", "sellerId"]).index("by_buyer", ["buyerId"]).index("by_seller", ["sellerId"]),
  wantedMessages: defineTable({
    conversationId: v.id("wantedConversations"), senderId: v.id("users"), recipientId: v.id("users"),
    content: v.string(), photoIds: v.array(v.id("wantedReplyPhotos")), read: v.boolean(), createdAt: v.number(),
  }).index("by_conversation", ["conversationId"]).index("by_sender", ["senderId"]).index("by_conversation_recipient_read", ["conversationId", "recipientId", "read"]),
  wantedReplyPhotos: defineTable({
    userId: v.id("users"), requestId: v.id("wantedRequests"), conversationId: v.optional(v.id("wantedConversations")),
    messageId: v.optional(v.id("wantedMessages")), token: v.string(),
    status: v.union(v.literal("awaiting"), v.literal("uploading"), v.literal("uploaded"), v.literal("processing"), v.literal("ready")),
    sourceId: v.optional(v.id("_storage")), detailId: v.optional(v.id("_storage")),
    createdAt: v.number(), expiresAt: v.number(),
  }).index("by_token", ["token"]).index("by_user_request", ["userId", "requestId"]).index("by_expiry", ["expiresAt"]),
  photoRequestPairs: defineTable({
    vehicleId: v.id("vehicles"), buyerId: v.id("users"),
    openRequestId: v.optional(v.id("photoRequests")), disabledAt: v.optional(v.number()), updatedAt: v.number(),
  }).index("by_vehicle_buyer", ["vehicleId", "buyerId"]),
  photoRequests: defineTable({
    vehicleId: v.id("vehicles"), conversationId: v.id("conversations"), buyerId: v.id("users"), sellerId: v.id("users"),
    status: v.union(v.literal("requested"), v.literal("replied"), v.literal("followup"), v.literal("declined"), v.literal("closed")),
    views: v.array(v.string()), note: v.optional(v.string()), createdAt: v.number(), updatedAt: v.number(), closedAt: v.optional(v.number()),
  }).index("by_conversation_created", ["conversationId", "createdAt"]).index("by_vehicle_buyer", ["vehicleId", "buyerId"]),
  photoRequestEntries: defineTable({
    requestId: v.id("photoRequests"), senderId: v.id("users"), kind: v.union(v.literal("request"), v.literal("reply"), v.literal("followup")),
    content: v.string(), views: v.optional(v.array(v.string())), photoIds: v.optional(v.array(v.id("photoRequestPhotos"))), createdAt: v.number(),
  }).index("by_request_created", ["requestId", "createdAt"]).index("by_sender", ["senderId"]),
  photoRequestPhotos: defineTable({
    userId: v.id("users"), requestId: v.id("photoRequests"), entryId: v.optional(v.id("photoRequestEntries")), token: v.string(),
    status: v.union(v.literal("awaiting"), v.literal("uploading"), v.literal("uploaded"), v.literal("processing"), v.literal("ready")),
    sourceId: v.optional(v.id("_storage")), detailId: v.optional(v.id("_storage")), createdAt: v.number(), expiresAt: v.number(),
  }).index("by_token", ["token"]).index("by_user_request", ["userId", "requestId"]).index("by_expiry", ["expiresAt"])
    .index("by_source", ["sourceId"]).index("by_detail", ["detailId"]),
  photoPublicSelections: defineTable({
    photoId: v.id("photoRequestPhotos"), requestId: v.id("photoRequests"), vehicleId: v.id("vehicles"), sellerId: v.id("users"),
    caption: v.string(), revision: v.number(), vehicleRevision: v.number(),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected"), v.literal("stale")),
    reason: v.optional(v.string()), createdAt: v.number(), reviewedAt: v.optional(v.number()), reviewerId: v.optional(v.id("users")),
    publicMediaId: v.optional(v.id("vehicleMedia")),
  }).index("by_photo", ["photoId"]).index("by_status", ["status", "createdAt"]).index("by_request", ["requestId"]).index("by_seller", ["sellerId"]),
  userBlocks: defineTable({ userId: v.id("users"), blockedUserId: v.id("users"), createdAt: v.number() }).index("by_pair", ["userId", "blockedUserId"]).index("by_user", ["userId"]).index("by_blocked_user", ["blockedUserId"]),
  trustRateLimits: defineTable({ userId: v.id("users"), action: v.string(), windowStart: v.number(), count: v.number() }).index("by_user_action", ["userId", "action"]),
  trustNotes: defineTable({ reportId: v.id("trustReports"), adminId: v.id("users"), note: v.string(), reason: v.string(), createdAt: v.number() }).index("by_report", ["reportId"]),
  trustAppeals: defineTable({ userId: v.id("users"), reportId: v.optional(v.id("trustReports")), message: v.string(), status: v.union(v.literal("open"), v.literal("reviewing"), v.literal("resolved")), response: v.optional(v.string()), createdAt: v.number(), updatedAt: v.number(), resolvedAt: v.optional(v.number()), retentionReviewedAt: v.optional(v.number()) }).index("by_user", ["userId"]).index("by_status", ["status"]).index("by_report", ["reportId"]).index("by_report_status", ["reportId", "status"]).index("by_report_resolved", ["reportId", "resolvedAt"]),
  ownershipReviewCases: defineTable({
    vehicleId: v.id("vehicles"), triggers: v.array(v.string()), request: v.optional(v.string()),
    clearedRevision: v.optional(v.number()), reviewerId: v.optional(v.id("users")), reason: v.optional(v.string()),
    documentId: v.optional(v.id("ownershipDocuments")),
  }).index("by_vehicle", ["vehicleId"]),
  ownershipDocuments: defineTable({ vehicleVin: v.optional(v.string()), userId: v.id("users"), vehicleId: v.optional(v.id("vehicles")), storageId: v.id("_storage"), status: v.union(v.literal("pending"), v.literal("verified"), v.literal("rejected"), v.literal("cancelled")), createdAt: v.number(), expiresAt: v.number(), reviewedAt: v.optional(v.number()), reviewerId: v.optional(v.id("users")), reason: v.optional(v.string()) }).index("by_vehicle", ["vehicleId"]).index("by_user", ["userId"]).index("by_expiry", ["expiresAt"]).index("by_storage", ["storageId"]).index("by_status", ["status"]),
  identityReviews: defineTable({ userId: v.id("users"), status: v.union(v.literal("pending"), v.literal("verified"), v.literal("rejected"), v.literal("cancelled")), createdAt: v.number(), updatedAt: v.number(), reviewerId: v.optional(v.id("users")), reason: v.optional(v.string()) }).index("by_user", ["userId"]).index("by_status", ["status"]),
  vehicleCatalog: defineTable(catalogFields).index("by_vehicle", ["vehicleId"]).index("by_sitemap_shard", ["sitemapShard"]),
  vehicleSearchTerms: defineTable({ ...catalogFields, token: v.string(), scope: v.string() })
    .index("by_vehicle", ["vehicleId"])
    .index("by_price", ["token", "scope", "price"])
    .index("by_mileage", ["token", "scope", "mileageMiles"])
    .index("by_year", ["token", "scope", "year"])
    .index("by_recency", ["token", "scope", "listedAt"]),
  discoveryCounters: defineTable({ key: v.string(), next: v.number() }).index("by_key", ["key"]),
  // First-party aggregate activity only: no visitor, listing, ZIP, or coordinate fields.
  discoveryActivity: defineTable({ day: v.number(), kind: v.union(
    v.literal("zip_entry"), v.literal("zero_results"), v.literal("radius_expand"),
    v.literal("nationwide_view"), v.literal("listing_click")), count: v.number() })
    .index("by_day_kind", ["day", "kind"]).index("by_day", ["day"]),
  savedSearches: defineTable({ userId: v.id("users"), name: v.string(), filters: discoveryFilters, sort: discoverySort, createdAt: v.number() }).index("by_user", ["userId"]),
  recentViews: defineTable({ userId: v.id("users"), vehicleId: v.id("vehicles"), viewedAt: v.number() })
    .index("by_user_time", ["userId", "viewedAt"]).index("by_user_vehicle", ["userId", "vehicleId"]),
  listingNotifications: defineTable({
    userId: v.id("users"), vehicleId: v.id("vehicles"), kind: v.string(),
    message: v.string(), createdAt: v.number(), readAt: v.optional(v.number()),
  }).index("by_user", ["userId"]),
  listingViews: defineTable({
    vehicleId: v.id("vehicles"), visitorKey: v.string(), day: v.number(), createdAt: v.number(),
  }).index("by_vehicle_visitor_day", ["vehicleId", "visitorKey", "day"]).index("by_created", ["createdAt"]),
  vehicleMedia: defineTable({
    userId: v.id("users"),
    token: v.string(),
    status: v.union(v.literal("awaiting"), v.literal("uploading"), v.literal("uploaded"), v.literal("processing"), v.literal("ready")),
    createdAt: v.number(),
    expiresAt: v.number(),
    sourceId: v.optional(v.id("_storage")),
    thumbnailId: v.optional(v.id("_storage")),
    detailId: v.optional(v.id("_storage")),
    vehicleId: v.optional(v.id("vehicles")),
  }).index("by_token", ["token"]).index("by_user", ["userId"]).index("by_expiry", ["expiresAt"])
    .index("by_source", ["sourceId"]).index("by_thumbnail", ["thumbnailId"]).index("by_detail", ["detailId"]),
  vinDecodes: defineTable({ ...decodedFields, decodedAt: v.number() }).index("by_vin", ["vin"]).index("by_decoded", ["decodedAt"]),
  vinDecodeLimits: defineTable({ userId: v.id("users"), requestedAt: v.number() }).index("by_user", ["userId"]),
  vehicleModerationLog: defineTable({ vehicleId: v.id("vehicles"), ...moderationEntry.fields }).index("by_vehicle", ["vehicleId"]),
  // No public read/write functions: provisioning evidence is operator-only.
  adminAuditLog: defineTable({
    action: v.string(),
    targetUserId: v.optional(v.id("users")),
    actorId: v.optional(v.id("users")),
    vehicleId: v.optional(v.id("vehicles")),
    wantedRequestId: v.optional(v.id("wantedRequests")),
    reportId: v.optional(v.id("trustReports")),
    source: v.string(),
    reason: v.string(),
    createdAt: v.number(),
  }),
  users: defineTable({
    deletedAt: v.optional(v.number()),
    notificationPreferences: v.optional(notificationPreferences),
    suspendedAt: v.optional(v.number()),
    suspensionReason: v.optional(v.string()),
    emailVerified: v.optional(v.boolean()),
    phoneVerified: v.optional(v.boolean()),
    phone: v.optional(v.string()),
    name: v.string(),
    // this is the Clerk ID, stored in the subject JWT field
    externalId: v.string(),
    email: v.string(),
    role: v.union(
      v.literal("user"),
      v.literal("admin"),
      v.literal("superAdmin")
    ),
    createdAt: v.number(),
    // Signed Clerk creation time for future signup-consent cohort decisions.
    // Optional until legacy accounts have been backfilled and audited.
    clerkCreatedAt: v.optional(v.number()),
  }).index("byExternalId", ["externalId"]).index("byEmail", ["email"]),

  cities: defineTable({
    name: v.string(),
    state: v.string(),
    slug: v.string(),
    active: v.boolean(),
    createdAt: v.number(),
  }).index("by_slug", ["slug"]),

  vehicles: defineTable({
    // Retain legacy deployment fields; current lifecycle uses registrations and status.
    eventId: v.optional(v.id("events")),
    saleStatus: v.optional(v.string()),
    userId: v.id("users"),
    title: v.string(),
    make: v.string(),
    model: v.string(),
    year: v.number(),
    mileage: v.number(),
    price: v.number(),
    vin: v.optional(v.string()),
    vinKey: v.optional(v.string()),
    ownershipRole: v.optional(v.union(v.literal("owner"), v.literal("authorized"))),
    ownershipAttestedAt: v.optional(v.number()),
    moderationRemovedAt: v.optional(v.number()),
    availabilityDueAt: v.optional(v.number()),
    availabilityNextCheckAt: v.optional(v.number()),
    availabilityConfirmedAt: v.optional(v.number()),
    availabilityExpiredAt: v.optional(v.number()),
    availabilityHistory: v.optional(v.array(v.object({ kind: v.string(), at: v.number(), actorId: v.optional(v.id("users")) }))),
    photos: v.array(v.string()),
    media: v.optional(v.array(v.object({ id: v.id("vehicleMedia"), caption: v.string(), view: v.optional(v.union(v.literal("front"), v.literal("rear"), v.literal("left side"), v.literal("right side"), v.literal("interior"))) }))),
    description: v.string(),
    contactInfo: v.string(),
    ...optionalSpecificationFields,
    vinVerificationStatus: v.optional(v.union(v.literal("unverified"), v.literal("decoded"))),
    vinDecodedAt: v.optional(v.number()),
    moderationReason: v.optional(v.string()),
    moderationHistory: v.optional(v.array(moderationEntry)),
    status: storedListingStatus,
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    viewCount: v.optional(v.number()),
    draftRequestId: v.optional(v.string()),
    discoverySitemapShard: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_draft_request", ["userId", "draftRequestId"])
    .index("by_vin_key", ["vinKey"])
    .index("by_status", ["status"])
    .index("by_make_model", ["make", "model"])
    .index("by_price_range", ["price"])
    .index("by_status_updated", ["status", "updatedAt"])
    .index("by_status_availability_check", ["status", "availabilityNextCheckAt"]),

  events: defineTable({
    eventRules: v.optional(v.string()), registrationDeadline: v.optional(v.number()), vendorInstructions: v.optional(v.string()),
    onSiteContact: v.optional(v.object({ name: v.string(), phone: v.string(), email: v.optional(v.string()) })),
    onSiteContactVisibility: v.optional(v.union(v.literal("vendors"), v.literal("public"))),
    registrationFeeCents: v.optional(v.number()),
    timeZone: v.optional(v.string()),
    cancelledAt: v.optional(v.number()),
    cancellationReason: v.optional(v.string()),
    cityId: v.id("cities"),
    name: v.string(),
    date: v.number(),
    endsAt: v.optional(v.number()),
    location: v.string(),
    address: v.string(),
    capacity: v.number(),
    description: v.string(),
    createdAt: v.number(),
  })
    .index("by_city", ["cityId"])
    .index("by_date", ["date"]),

  registrations: defineTable({
    rosterSearch: v.optional(v.string()),
    checkinRevision: v.optional(v.number()), checkedInAt: v.optional(v.number()), checkedInBy: v.optional(v.id("users")),
    legacyMigrationAttempts: v.optional(v.number()),
    legacyMigrationNextAttemptAt: v.optional(v.number()),
    legacyMigrationError: v.optional(v.string()),
    reservationId: v.optional(v.id("eventReservations")), paymentRecordId: v.optional(v.id("eventPayments")), stripeCustomerId: v.optional(v.string()), receiptUrl: v.optional(v.string()), cancelledAt: v.optional(v.number()), refundRequestedAt: v.optional(v.number()), stripeRefundId: v.optional(v.string()),
    eventId: v.id("events"),
    vehicleId: v.id("vehicles"),
    userId: v.id("users"),
    paymentStatus: v.union(
      v.literal("pending"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("refund_pending"),
      v.literal("refunded")
    ),
    stripePaymentId: v.optional(v.string()),
    qrCodeData: v.optional(v.string()),
    checkedIn: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_event", ["eventId"])
    .index("by_event_qr", ["eventId", "qrCodeData"])
    .index("by_event_user_status", ["eventId", "userId", "paymentStatus"])
    .index("by_vehicle", ["vehicleId"])
    .index("by_vehicle_status", ["vehicleId", "paymentStatus"])
    .index("by_user", ["userId"])
    .index("by_payment_status", ["paymentStatus"])
     .index("by_event_vehicle", ["eventId", "vehicleId"])
    .index("by_event_vehicle_status", ["eventId", "vehicleId", "paymentStatus"])
    .index("by_legacy_migration", ["paymentStatus", "paymentRecordId", "legacyMigrationNextAttemptAt"])
    .index("by_legacy_error", ["paymentStatus", "paymentRecordId", "legacyMigrationError"])
    .index("by_stripe_payment", ["stripePaymentId"])
    .searchIndex("search_roster", { searchField: "rosterSearch", filterFields: ["eventId"] }),

  conversations: defineTable({
    vehicleId: v.id("vehicles"),
    participant1Id: v.id("users"),
    participant2Id: v.id("users"),
    lastMessageAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_vehicle", ["vehicleId"])
    .index("by_participant1", ["participant1Id"])
    .index("by_participant2", ["participant2Id"])
    .index("by_participants", ["participant1Id", "participant2Id"])
    .index("by_vehicle_participants", [
      "vehicleId",
      "participant1Id",
      "participant2Id",
    ]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    senderId: v.id("users"),
    recipientId: v.id("users"),
    content: v.string(),
    read: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_conversation", ["conversationId"])
    .index("by_sender", ["senderId"])
    .index("by_recipient", ["recipientId"])
    .index("by_recipient_read", ["recipientId", "read"])
    .index("by_conversation_recipient_read", ["conversationId", "recipientId", "read"]),

  engagementPairs: defineTable({
    vehicleId: v.id("vehicles"), buyerId: v.id("users"), sellerId: v.id("users"),
    kind: v.union(v.literal("active"), v.literal("reserved")),
    firstAt: v.number(), respondedAt: v.optional(v.number()), purgeAt: v.number(),
    firstSource: v.union(v.literal("message"), v.literal("offer")),
    excludedAt: v.optional(v.number()),
    excludedBy: v.optional(v.id("users")),
  }).index("by_vehicle_buyer_kind", ["vehicleId", "buyerId", "kind"]).index("by_first_at", ["firstAt"]).index("by_purge_at", ["purgeAt"]),
  engagementTracking: defineTable({ key: v.literal("global"), startedAt: v.number() }).index("by_key", ["key"]),

  favorites: defineTable({
    userId: v.id("users"),
    vehicleId: v.id("vehicles"),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_vehicle", ["vehicleId"])
    .index("by_user_vehicle", ["userId", "vehicleId"]),

  comparisons: defineTable({
    userId: v.id("users"),
    token: v.string(),
    vehicleIds: v.array(v.id("vehicles")),
    createdAt: v.number(),
  }).index("by_user", ["userId"]).index("by_token", ["token"]),
});
