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
const auth = await import("../convex/lib/authorization.ts");
const trust = await import("../convex/lib/trustGuards.ts");
const visibility = await import("../convex/lib/vehicleVisibility.ts");
const discoveryIndex = await import("../convex/lib/discoveryIndex.ts");
const discovery = await import("../convex/discovery.ts");
const wantedApi = await import("../convex/wanted.ts");
const deletion = await import("../convex/accountDeletion.ts");
const emailRecords = await import("../convex/emailRecords.ts");
const photoRequestMedia = await import("../convex/photoRequestMedia.ts");
const wantedMedia = await import("../convex/wantedMedia.ts");
const conversations = await import("../convex/conversations.ts");
const messages = await import("../convex/messages.ts");
const photoRequests = await import("../convex/photoRequests.ts");
const wantedConversations = await import("../convex/wantedConversations.ts");

function fixture() {
  let subject = "clerk-owner";
  const owner = { _id: "owner", externalId: "clerk-owner", name: "Private Seller", email: "seller@example.com", phone: "919-555-0100", emailVerified: true, phoneVerified: true, role: "user", createdAt: 1, clerkCreatedAt: 1_700_000_000_000 };
  const vehicle = { _id: "vehicle", userId: "owner", status: "active", title: "Private car", make: "Honda", model: "Pilot", year: 2019, mileage: 100, price: 1000, photos: ["https://example.com/car.jpg"], media: [], description: "Private description", contactInfo: "private phone", vin: "PRIVATEVIN", location: { city: "Raleigh", state: "NC" }, createdAt: 1 };
  const wanted = { _id: "wanted", userId: "owner", status: "active", title: "Wanted family SUV", maxBudget: 28000, zip: "27601", area: "Raleigh, NC", make: "Honda", createdAt: 1 };
  const tables = { users: [owner, { _id: "buyer", externalId: "clerk-buyer", name: "Buyer", email: "buyer@example.com", emailVerified: true, role: "user" }, { _id: "outsider", externalId: "clerk-outsider", role: "user" }], vehicles: [vehicle], wantedRequests: [wanted], conversations: [], messages: [], photoRequests: [], photoRequestEntries: [], wantedConversations: [], wantedMessages: [], photoPublicSelections: [], offerCycles: [], offerThreads: [], offerActions: [], offerNoticeRefs: [], vehicleCatalog: [], vehicleSearchTerms: [], favorites: [], savedSearches: [], recentViews: [], notifications: [], listingNotifications: [], emailOutbox: [], vehicleMedia: [], ownershipUploadLeases: [], ownershipDocuments: [], identityReviews: [], vinDecodeLimits: [], trustRateLimits: [], userBlocks: [], retentionHolds: [], photoRequestPhotos: [], wantedReplyPhotos: [], policyAcceptances: [], eventPayments: [], trustReports: [], adminAuditLog: [] };
  const scheduled = [];
  const deletedStorage = [];
  const query = table => {
    const predicates = [];
    const builder = { eq(field, value) { predicates.push(row => row[field] === value); return builder; },
      gt(field, value) { predicates.push(row => row[field] > value); return builder; } };
    const rows = () => (tables[table] ?? []).filter(row => predicates.every(predicate => predicate(row)));
    const q = { withIndex(_index, filter) { filter(builder); return q; }, order() { return q; },
      unique: async () => rows()[0] ?? null, first: async () => rows()[0] ?? null, take: async count => rows().slice(0, count), collect: async () => rows(),
      paginate: async ({ numItems, cursor }) => {
        // Model a stable index cursor even when cleanup deletes earlier rows.
        const remaining = rows().filter(row => cursor === null || row._id > cursor).sort((a, b) => a._id.localeCompare(b._id));
        const page = remaining.slice(0, numItems);
        return { page, isDone: remaining.length <= numItems, continueCursor: page.at(-1)?._id ?? cursor };
      } };
    return q;
  };
  const ctx = { auth: { getUserIdentity: async () => subject ? { subject } : null },
    db: { normalizeId: (_table, value) => value, query,
      insert: async (table, fields) => { const id = `${table}-${tables[table].length + 1}`; tables[table].push({ _id: id, ...fields }); return id; },
      get: async id => Object.values(tables).flat().find(row => row._id === id) ?? null,
      patch: async (id, fields) => Object.assign(Object.values(tables).flat().find(row => row._id === id), fields),
      delete: async id => { for (const rows of Object.values(tables)) { const index = rows.findIndex(row => row._id === id); if (index >= 0) rows.splice(index, 1); } } },
    scheduler: { runAfter: async (...args) => scheduled.push(args), runAt: async (...args) => scheduled.push(args) }, storage: { delete: async id => deletedStorage.push(id) } };
  return { ctx, owner, vehicle, wanted, tables, scheduled, deletedStorage, as: value => { subject = value; } };
}

test("Clerk deletion creates an idempotent scrubbed tombstone and delayed upsert cannot restore it", async () => {
  const f = fixture();
  f.owner.suspendedAt = 123;
  f.owner.suspensionReason = "Private safety case details";
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  assert.equal(f.owner._id, "owner");
  assert.equal(f.owner.name, "Deleted account");
  assert.equal(f.owner.email, "");
  assert.equal(f.owner.phone, undefined);
  assert.equal(f.owner.clerkCreatedAt, undefined);
  assert.equal(f.owner.suspendedAt, undefined);
  assert.equal(f.owner.suspensionReason, undefined);
  assert.ok(f.owner.deletedAt);
  assert.deepEqual(f.scheduled[0][2], { userId: "owner", phase: "vehicles", cursor: null });
  const firstDeletedAt = f.owner.deletedAt;
  f.owner.suspendedAt = 123;
  f.owner.suspensionReason = "Legacy duplicate reason";
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  assert.equal(f.owner.deletedAt, firstDeletedAt);
  assert.equal(f.owner.suspendedAt, undefined);
  assert.equal(f.owner.suspensionReason, undefined);
  await users.upsertFromClerk._handler(f.ctx, { data: { id: "clerk-owner", first_name: "Restored", last_name: "Name", email_addresses: [] } });
  assert.equal(f.owner.name, "Deleted account");
  assert.equal(await auth.getCurrentUser(f.ctx), null);
  await assert.rejects(auth.requireCurrentUser(f.ctx), /Authentication required/);
});

test("deleted accounts leave the moderation queue without discarding review evidence", async () => {
  const f = fixture();
  f.tables.identityReviews.push({ _id: "identity", userId: "owner", status: "pending", createdAt: 1, updatedAt: 1 });
  for (let index = 0; index < 101; index++) f.tables.ownershipDocuments.push({
    _id: `document-${String(index).padStart(3, "0")}`, userId: "owner", status: "pending",
    storageId: `storage-${index}`, createdAt: 1, expiresAt: Date.now() + 30 * 86_400_000,
  });
  f.tables.ownershipDocuments.push({ _id: "verified-document", userId: "owner", status: "verified",
    storageId: "verified-storage", createdAt: 1, expiresAt: Date.now() + 30 * 86_400_000 });
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  let cursor = null;
  for (let page = 0; page < 3; page++) {
    await deletion.cleanup._handler(f.ctx, { userId: "owner", phase: "pendingTrustReviews", cursor });
    const continuation = f.scheduled.at(-1)?.[2];
    if (continuation?.phase !== "pendingTrustReviews") break;
    cursor = continuation.cursor;
  }
  assert.equal(f.tables.identityReviews[0].status, "cancelled");
  assert.equal(f.tables.ownershipDocuments.filter(row => row.status === "pending").length, 0);
  assert.equal(f.tables.ownershipDocuments.filter(row => row.status === "cancelled").length, 101);
  assert.equal(f.tables.ownershipDocuments.find(row => row._id === "verified-document").status, "verified");
  assert.equal(f.tables.ownershipDocuments.length, 102);
  await deletion.cleanup._handler(f.ctx, { userId: "owner", phase: "pendingTrustReviews", cursor: null });
  assert.equal(f.tables.ownershipDocuments.filter(row => row.status === "cancelled").length, 101);
});

test("review queue backfill pages existing tombstones without scheduling live accounts", async () => {
  const f = fixture();
  for (let index = 0; index < 60; index++) f.tables.users.push({
    _id: `live-${String(index).padStart(3, "0")}`, externalId: `clerk-live-${index}`, role: "user",
  });
  f.tables.users.push({ _id: "zz-deleted", externalId: "clerk-old-deleted", role: "user", deletedAt: 1 });
  const first = await deletion.backfillPendingTrustReviews._handler(f.ctx, { cursor: null });
  assert.equal(first.scanned, 50);
  assert.equal(first.scheduled, 0);
  assert.equal(first.isDone, false);
  const continuation = f.scheduled.at(-1)?.[2];
  assert.ok(continuation?.cursor);
  const second = await deletion.backfillPendingTrustReviews._handler(f.ctx, continuation);
  assert.equal(second.scanned, 14);
  assert.equal(second.scheduled, 1);
  assert.equal(second.isDone, true);
  assert.deepEqual(f.scheduled.at(-1)?.[2], { userId: "zz-deleted", phase: "pendingTrustReviews", cursor: null });
});

test("delete-before-create webhook order leaves an unrevivable tombstone", async () => {
  const f = fixture();
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-unknown" });
  const tombstone = f.tables.users.find(row => row.externalId === "clerk-unknown");
  assert.equal(tombstone.name, "Deleted account");
  await users.upsertFromClerk._handler(f.ctx, { data: { id: "clerk-unknown", first_name: "Late", email_addresses: [] } });
  assert.equal(tombstone.name, "Deleted account");
});

test("tombstoned seller content disappears before bounded cleanup finishes", async () => {
  const f = fixture();
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  assert.equal(await visibility.isPublicVehicleFromActiveSeller(f.ctx, f.vehicle), false);
  f.wanted.expiresAt = Date.now() + 86_400_000;
  assert.deepEqual((await wantedApi.browse._handler(f.ctx, { paginationOpts: { cursor: null, numItems: 10 } })).page, []);
  assert.deepEqual(await discovery.sharedListing._handler(f.ctx, { id: "vehicle" }), { kind: "unavailable" });
  await assert.rejects(trust.assertCanContact(f.ctx, "buyer", "owner"), /cannot receive messages/);
});

test("a delayed discovery sync cannot republish a deleted seller before cleanup", async () => {
  const f = fixture();
  f.tables.vehicleCatalog.push({ _id: "catalog", vehicleId: "vehicle", makeKey: "honda" });
  f.tables.vehicleSearchTerms.push({ _id: "term", vehicleId: "vehicle", token: "pilot" });

  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  // Model a queued index update running after the tombstone but before the
  // scheduled listing cleanup. It must remove stale postings, not rebuild them.
  await discoveryIndex.syncDiscovery(f.ctx, "vehicle");
  assert.deepEqual(f.tables.vehicleCatalog, []);
  assert.deepEqual(f.tables.vehicleSearchTerms, []);
  assert.equal(f.vehicle.status, "active");

  await users.upsertFromClerk._handler(f.ctx, { data: {
    id: "clerk-owner", first_name: "Late", last_name: "Update", email_addresses: [],
  } });
  await discoveryIndex.syncDiscovery(f.ctx, "vehicle");
  assert.deepEqual(f.tables.vehicleCatalog, []);
  assert.deepEqual(f.tables.vehicleSearchTerms, []);
  assert.equal(f.owner.name, "Deleted account");
});

test("survivor keeps read-only listing, photo-request, and original wanted history after deletion", async () => {
  const f = fixture();
  f.wanted.expiresAt = Date.now() + 86_400_000;
  Object.assign(f.wanted, { model: "Pilot", yearMin: 2018, maxMileage: 80000 });
  f.tables.conversations.push({ _id: "listing-thread", vehicleId: "vehicle", participant1Id: "buyer", participant2Id: "owner", lastMessageAt: 10 });
  f.tables.messages.push({ _id: "listing-message", conversationId: "listing-thread", senderId: "owner", recipientId: "buyer", content: "Earlier listing message", read: false, createdAt: 10 });
  f.tables.photoRequests.push({ _id: "photo-request", conversationId: "listing-thread", vehicleId: "vehicle", buyerId: "buyer", sellerId: "owner", status: "replied", views: ["interior"], note: "Earlier request", createdAt: 10, updatedAt: 10 });
  f.tables.photoRequestEntries.push({ _id: "photo-entry", requestId: "photo-request", senderId: "owner", kind: "reply", content: "Earlier private photo", photoIds: ["request-photo"], createdAt: 10 });
  f.tables.photoRequestPhotos.push({ _id: "request-photo", userId: "owner", requestId: "photo-request", entryId: "photo-entry", detailId: "private-request-blob", status: "ready" });
  const original = { title: f.wanted.title, maxBudget: f.wanted.maxBudget, area: f.wanted.area,
    make: f.wanted.make, model: f.wanted.model, yearMin: f.wanted.yearMin, maxMileage: f.wanted.maxMileage };
  f.tables.wantedConversations.push({ _id: "wanted-thread", requestId: "wanted", buyerId: "owner", sellerId: "buyer", requestSnapshot: original,
    sellerVehicle: { year: 2020, make: "Honda", model: "Pilot", askingPrice: 25000, mileage: 30000, city: "Raleigh", state: "NC" }, createdAt: 10, lastMessageAt: 10 });
  f.tables.wantedMessages.push({ _id: "wanted-message", conversationId: "wanted-thread", senderId: "buyer", recipientId: "owner", content: "Earlier wanted reply", photoIds: ["wanted-photo"], read: false, createdAt: 10 });
  f.tables.wantedReplyPhotos.push({ _id: "wanted-photo", userId: "buyer", requestId: "wanted", conversationId: "wanted-thread", messageId: "wanted-message", detailId: "private-wanted-blob", status: "ready" });

  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  for (const phase of ["vehicles", "wanted", "photoRequestUploads", "wantedReplyUploads"])
    await deletion.cleanup._handler(f.ctx, { userId: "owner", phase, cursor: null });
  assert.equal(f.wanted.title, "");
  assert.deepEqual((await wantedApi.browse._handler(f.ctx, { paginationOpts: { cursor: null, numItems: 10 } })).page, []);

  f.as("clerk-buyer");
  const listingThreads = await conversations.getConversationsByUser._handler(f.ctx, {});
  assert.equal(listingThreads[0].otherUserName, "Deleted account");
  assert.equal(listingThreads[0].vehicleTitle, "Listing no longer public");
  assert.equal((await messages.getMessagesByConversation._handler(f.ctx, { conversationId: "listing-thread", paginationOpts: { cursor: null, numItems: 10 } })).page[0].content, "Earlier listing message");
  assert.deepEqual((await photoRequests.listEntries._handler(f.ctx, { requestId: "photo-request", paginationOpts: { cursor: null, numItems: 10 } })).page[0].photoIds, ["request-photo"]);
  assert.equal(await photoRequestMedia.authorizePhoto._handler(f.ctx, { photoId: "request-photo" }), "private-request-blob");
  const wantedThread = await wantedConversations.getThread._handler(f.ctx, { conversationId: "wanted-thread" });
  assert.equal(wantedThread.otherUserName, "Deleted account");
  assert.equal(wantedThread.canContact, false);
  assert.deepEqual(wantedThread.conversation.requestSnapshot, original);
  assert.equal((await wantedConversations.listMessages._handler(f.ctx, { conversationId: "wanted-thread", paginationOpts: { cursor: null, numItems: 10 } })).page[0].content, "Earlier wanted reply");
  assert.equal(await wantedMedia.authorizePhoto._handler(f.ctx, { photoId: "wanted-photo" }), "private-wanted-blob");
  await assert.rejects(messages.sendMessage._handler(f.ctx, { recipientId: "owner", vehicleId: "vehicle", content: "New message" }), /cannot receive messages/);
  await assert.rejects(photoRequests.followUp._handler(f.ctx, { requestId: "photo-request", content: "New follow-up" }), /unavailable|cannot receive messages/i);
  await assert.rejects(wantedConversations.send._handler(f.ctx, { conversationId: "wanted-thread", content: "New message" }), /cannot receive messages/);
  assert.equal(f.tables.photoRequestEntries.length, 1);

  f.as("clerk-outsider");
  await assert.rejects(messages.getMessagesByConversation._handler(f.ctx, { conversationId: "listing-thread", paginationOpts: { cursor: null, numItems: 10 } }), /Conversation not found/);
  await assert.rejects(photoRequests.listEntries._handler(f.ctx, { requestId: "photo-request", paginationOpts: { cursor: null, numItems: 10 } }), /unavailable/i);
  await assert.rejects(photoRequestMedia.authorizePhoto._handler(f.ctx, { photoId: "request-photo" }), /Photo unavailable/);
  await assert.rejects(wantedConversations.getThread._handler(f.ctx, { conversationId: "wanted-thread" }), /Conversation unavailable/);
  await assert.rejects(wantedMedia.authorizePhoto._handler(f.ctx, { photoId: "wanted-photo" }), /Photo unavailable/);

  f.as(null);
  await assert.rejects(messages.getMessagesByConversation._handler(f.ctx, { conversationId: "listing-thread", paginationOpts: { cursor: null, numItems: 10 } }), /Authentication required/);
  await assert.rejects(wantedConversations.getThread._handler(f.ctx, { conversationId: "wanted-thread" }), /Authentication required/);
});

test("deleting the listing buyer and wanted seller leaves the opposite participant's private history", async () => {
  const f = fixture();
  f.vehicle.userId = "buyer";
  f.wanted.userId = "buyer";
  Object.assign(f.wanted, { model: "Pilot", yearMin: 2018, maxMileage: 80000 });
  f.tables.conversations.push({ _id: "listing-thread", vehicleId: "vehicle", participant1Id: "buyer", participant2Id: "owner", lastMessageAt: 10 });
  f.tables.messages.push({ _id: "listing-message", conversationId: "listing-thread", senderId: "owner", recipientId: "buyer", content: "Buyer inquiry before deletion", read: false, createdAt: 10 });
  f.tables.photoRequests.push({ _id: "photo-request", conversationId: "listing-thread", vehicleId: "vehicle", buyerId: "owner", sellerId: "buyer", status: "followup", views: ["rear"], createdAt: 10, updatedAt: 10 });
  f.tables.photoRequestEntries.push({ _id: "photo-entry", requestId: "photo-request", senderId: "buyer", kind: "reply", content: "Private seller reply", photoIds: ["request-photo"], createdAt: 10 });
  f.tables.photoRequestEntries.push({ _id: "photo-followup", requestId: "photo-request", senderId: "owner", kind: "followup", content: "Earlier follow-up", createdAt: 11 });
  f.tables.photoRequestPhotos.push({ _id: "request-photo", userId: "buyer", requestId: "photo-request", entryId: "photo-entry", detailId: "seller-private-blob", status: "ready" });
  const original = { title: f.wanted.title, maxBudget: f.wanted.maxBudget, area: f.wanted.area,
    make: f.wanted.make, model: f.wanted.model, yearMin: f.wanted.yearMin, maxMileage: f.wanted.maxMileage };
  f.tables.wantedConversations.push({ _id: "wanted-thread", requestId: "wanted", buyerId: "buyer", sellerId: "owner", requestSnapshot: original,
    sellerVehicle: { year: 2020, make: "Honda", model: "Pilot", askingPrice: 25000, mileage: 30000, city: "Raleigh", state: "NC" }, createdAt: 10, lastMessageAt: 10 });
  f.tables.wantedMessages.push({ _id: "wanted-message", conversationId: "wanted-thread", senderId: "owner", recipientId: "buyer", content: "Seller response before deletion", photoIds: ["wanted-photo"], read: false, createdAt: 10 });
  f.tables.wantedReplyPhotos.push({ _id: "wanted-photo", userId: "owner", requestId: "wanted", conversationId: "wanted-thread", messageId: "wanted-message", detailId: "deleted-seller-blob", status: "ready" });

  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  for (const phase of ["vehicles", "wanted", "photoRequestUploads", "wantedReplyUploads"])
    await deletion.cleanup._handler(f.ctx, { userId: "owner", phase, cursor: null });
  f.as("clerk-buyer");
  assert.equal((await conversations.getConversationsByUser._handler(f.ctx, {}))[0].otherUserName, "Deleted account");
  assert.equal((await messages.getMessagesByConversation._handler(f.ctx, { conversationId: "listing-thread", paginationOpts: { cursor: null, numItems: 10 } })).page[0].content, "Buyer inquiry before deletion");
  assert.ok((await photoRequests.listEntries._handler(f.ctx, { requestId: "photo-request", paginationOpts: { cursor: null, numItems: 10 } })).page.some(entry => entry.photoIds.includes("request-photo")));
  assert.equal(await photoRequestMedia.authorizePhoto._handler(f.ctx, { photoId: "request-photo" }), "seller-private-blob");
  const wantedThread = await wantedConversations.getThread._handler(f.ctx, { conversationId: "wanted-thread" });
  assert.equal(wantedThread.otherUserName, "Deleted account");
  assert.equal(wantedThread.canContact, false);
  assert.deepEqual(wantedThread.conversation.requestSnapshot, original);
  assert.equal((await wantedConversations.listMessages._handler(f.ctx, { conversationId: "wanted-thread", paginationOpts: { cursor: null, numItems: 10 } })).page[0].content, "Seller response before deletion");
  assert.equal(await wantedMedia.authorizePhoto._handler(f.ctx, { photoId: "wanted-photo" }), "deleted-seller-blob");
  await assert.rejects(messages.sendMessage._handler(f.ctx, { recipientId: "owner", vehicleId: "vehicle", content: "New message" }), /cannot receive messages/);
  await assert.rejects(photoRequests.reply._handler(f.ctx, { requestId: "photo-request", content: "New photo reply" }), /cannot receive messages/);
  await assert.rejects(wantedConversations.send._handler(f.ctx, { conversationId: "wanted-thread", content: "New message" }), /cannot receive messages/);
  assert.equal(f.tables.photoRequestEntries.length, 2);
});

test("bounded cleanup archives public listings and scrubs wanted source while preserving IDs", async () => {
  const f = fixture();
  f.wanted.moderationReason = "Copied private suspension reason";
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  f.owner.suspendedAt = 123;
  f.owner.suspensionReason = "Legacy duplicate reason";
  await deletion.cleanup._handler(f.ctx, { userId: "owner", phase: "vehicles", cursor: null });
  assert.equal(f.owner.suspendedAt, undefined);
  assert.equal(f.owner.suspensionReason, undefined);
  assert.equal(f.vehicle.status, "archived");
  assert.deepEqual(f.vehicle.photos, []);
  assert.equal(f.vehicle.contactInfo, "");
  assert.equal(f.vehicle.vin, undefined);
  assert.deepEqual(f.scheduled.at(-1)[2], { userId: "owner", phase: "wanted", cursor: null });
  await deletion.cleanup._handler(f.ctx, { userId: "owner", phase: "wanted", cursor: null });
  assert.equal(f.wanted._id, "wanted");
  assert.equal(f.wanted.status, "deleted");
  assert.equal(f.wanted.zip, "");
  assert.equal(f.wanted.title, "");
  assert.equal(f.wanted.moderationReason, undefined);
  const selection = { _id: "selection", sellerId: "owner", status: "pending" };
  f.tables.photoPublicSelections.push(selection);
  await deletion.cleanup._handler(f.ctx, { userId: "owner", phase: "photoPublicSelections", cursor: null });
  assert.equal(selection.status, "stale");
  assert.equal(selection.reason, "Seller account deleted");
});

test("archiving a deleted seller's reserved listing closes its accepted offer", async () => {
  const f = fixture();
  f.vehicle.status = "reserved";
  const cycle = { _id: "cycle", vehicleId: "vehicle", winner: "thread", closedAt: undefined };
  const thread = { _id: "thread", cycleId: "cycle", vehicleId: "vehicle", sellerId: "owner", buyerId: "buyer", status: "reserved", version: 2, proposalVersion: 1, conversationId: "conversation" };
  f.tables.offerCycles.push(cycle);
  f.tables.offerThreads.push(thread);
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  await deletion.cleanup._handler(f.ctx, { userId: "owner", phase: "vehicles", cursor: null });
  assert.equal(f.vehicle.status, "archived");
  assert.equal(thread.status, "listing_closed");
  assert.ok(thread.closedAt);
  assert.ok(cycle.closedAt);
  assert.equal(cycle.winner, undefined);
});

test("archiving a deleted seller's active listing closes its offer cycle", async () => {
  const f = fixture();
  const cycle = { _id: "cycle", vehicleId: "vehicle", closedAt: undefined };
  f.tables.offerCycles.push(cycle);
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  await deletion.cleanup._handler(f.ctx, { userId: "owner", phase: "vehicles", cursor: null });
  assert.equal(f.vehicle.status, "archived");
  assert.ok(cycle.closedAt);
  assert.equal(cycle.needsClosure, true);
});

test("an email claimed before deletion is skipped at the final send check", async () => {
  const f = fixture();
  const outbox = { _id: "mail", userId: "owner", status: "sending", leaseToken: "lease",
    recipientEmail: "seller@example.com", unsubscribeToken: "unsubscribe" };
  f.tables.emailOutbox.push(outbox);
  assert.equal(await emailRecords.checkBeforeSend._handler(f.ctx, { id: "mail", leaseToken: "wrong" }), null);
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  assert.equal(await emailRecords.checkBeforeSend._handler(f.ctx, { id: "mail", leaseToken: "lease" }), null);
  assert.equal(outbox.status, "skipped");
  assert.equal(outbox.recipientEmail, undefined);
  assert.equal(outbox.leaseToken, undefined);
});

test("multi-page cleanup resumes after deleting earlier rows", async () => {
  const f = fixture();
  for (let index = 0; index < 120; index++) f.tables.favorites.push({ _id: `favorite-${String(index).padStart(3, "0")}`, userId: "owner", vehicleId: "vehicle" });
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  let cursor = null;
  for (let page = 0; page < 3; page++) {
    await deletion.cleanup._handler(f.ctx, { userId: "owner", phase: "favorites", cursor });
    const scheduled = f.scheduled.at(-1)?.[2];
    assert.ok(scheduled);
    if (page < 2) { assert.equal(scheduled.phase, "favorites"); cursor = scheduled.cursor; }
    else assert.equal(scheduled.phase, "savedSearches");
  }
  assert.equal(f.tables.favorites.length, 0);
});

test("deletion removes transient account data and unattached uploads but retains conversation photos", async () => {
  const f = fixture();
  f.tables.ownershipUploadLeases.push({ _id: "lease", userId: "owner", token: "secret" });
  f.tables.vinDecodeLimits.push({ _id: "vin-limit", userId: "owner" });
  f.tables.trustRateLimits.push({ _id: "rate-limit", userId: "owner" });
  f.tables.userBlocks.push({ _id: "outgoing-block", userId: "owner", blockedUserId: "buyer" });
  f.tables.userBlocks.push({ _id: "incoming-block", userId: "buyer", blockedUserId: "owner" });
  f.tables.userBlocks.push({ _id: "held-incoming-block", userId: "outsider", blockedUserId: "owner" });
  f.tables.retentionHolds.push({ _id: "safety-hold", table: "userBlocks", recordId: "held-incoming-block" });
  f.tables.photoRequestPhotos.push({ _id: "unattached-request", userId: "owner", sourceId: "source-1", detailId: "detail-1" });
  f.tables.photoRequestPhotos.push({ _id: "attached-request", userId: "owner", entryId: "entry", detailId: "detail-2" });
  f.tables.wantedReplyPhotos.push({ _id: "unattached-wanted", userId: "owner", sourceId: "source-3" });
  f.tables.wantedReplyPhotos.push({ _id: "attached-wanted", userId: "owner", messageId: "message", detailId: "detail-4" });
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  for (const phase of ["ownershipUploadLeases", "vinDecodeLimits", "trustRateLimits", "userBlocks", "photoRequestUploads", "wantedReplyUploads"])
    await deletion.cleanup._handler(f.ctx, { userId: "owner", phase, cursor: null });
  assert.equal(f.tables.ownershipUploadLeases.length, 0);
  assert.equal(f.tables.vinDecodeLimits.length, 0);
  assert.equal(f.tables.trustRateLimits.length, 0);
  assert.deepEqual(f.tables.userBlocks.map(row => row._id), ["incoming-block", "held-incoming-block"]);
  await deletion.cleanup._handler(f.ctx, { userId: "owner", phase: "blockedByOthers", cursor: null });
  assert.deepEqual(f.tables.userBlocks.map(row => row._id), ["held-incoming-block"]);
  f.tables.retentionHolds[0].releasedAt = Date.now();
  await deletion.cleanup._handler(f.ctx, { userId: "owner", phase: "blockedByOthers", cursor: null });
  assert.deepEqual(f.tables.userBlocks, []);
  assert.deepEqual(f.tables.photoRequestPhotos.map(row => row._id), ["attached-request"]);
  assert.deepEqual(f.tables.wantedReplyPhotos.map(row => row._id), ["attached-wanted"]);
  assert.deepEqual(f.deletedStorage.sort(), ["detail-1", "source-1", "source-3"]);
});

test("cleanup preserves consent, payment, safety, and audit evidence pending privacy review", async () => {
  const f = fixture();
  const records = {
    policyAcceptances: { _id: "consent", userId: "owner", termsVersion: "test-version" },
    eventPayments: { _id: "payment", userId: "owner", status: "paid" },
    trustReports: { _id: "safety", targetUserId: "owner", status: "open" },
    adminAuditLog: { _id: "audit", targetUserId: "owner", action: "reviewed" },
  };
  const expected = structuredClone(records);
  for (const [table, row] of Object.entries(records)) f.tables[table].push(row);
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  for (const phase of ["vehicles", "wanted", "photoPublicSelections", "ownershipUploadLeases", "vinDecodeLimits", "trustRateLimits", "userBlocks", "photoRequestUploads", "wantedReplyUploads", "comparisons", "favorites", "savedSearches", "recentViews", "notifications", "listingNotifications", "emailOutbox", "vehicleMedia"])
    await deletion.cleanup._handler(f.ctx, { userId: "owner", phase, cursor: null });
  for (const [table, row] of Object.entries(expected)) assert.deepEqual(f.tables[table], [row]);
});

test("in-flight private photo processing cannot complete after account deletion", async () => {
  const f = fixture();
  f.tables.photoRequestPhotos.push({ _id: "request-upload", userId: "owner", status: "processing", sourceId: "request-source", expiresAt: Date.now() + 1000 });
  f.tables.wantedReplyPhotos.push({ _id: "wanted-upload", userId: "owner", status: "processing", sourceId: "wanted-source", expiresAt: Date.now() + 1000 });
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  await assert.rejects(photoRequestMedia.complete._handler(f.ctx, { photoId: "request-upload", detailId: "request-detail" }), /Upload unavailable/);
  await assert.rejects(wantedMedia.complete._handler(f.ctx, { photoId: "wanted-upload", detailId: "wanted-detail" }), /Upload unavailable/);
  assert.equal(f.tables.photoRequestPhotos[0].detailId, undefined);
  assert.equal(f.tables.wantedReplyPhotos[0].detailId, undefined);
});

test("operator recovery restarts only a tombstoned account and records the reason", async () => {
  const f = fixture();
  await assert.rejects(deletion.restart._handler(f.ctx, { clerkUserId: "clerk-owner", reason: "Scheduled page failed" }), /Deleted account not found/);
  await users.deleteFromClerk._handler(f.ctx, { clerkUserId: "clerk-owner" });
  await assert.rejects(deletion.restart._handler(f.ctx, { clerkUserId: "clerk-owner", reason: "short" }), /recovery reason/);
  const result = await deletion.restart._handler(f.ctx, { clerkUserId: "clerk-owner", reason: "Scheduled cleanup page failed; restarting from first phase" });
  assert.deepEqual(result, { scheduled: true });
  assert.deepEqual(f.scheduled.at(-1)[2], { userId: "owner", phase: "vehicles", cursor: null });
  assert.equal(f.tables.adminAuditLog.length, 1);
  assert.equal(f.tables.adminAuditLog[0].targetUserId, "owner");
  assert.equal(f.tables.adminAuditLog[0].action, "account_deletion_cleanup_restarted");
});
