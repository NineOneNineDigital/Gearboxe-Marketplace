import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) for (const suffix of [".ts", ".js"]) {
    const candidate = new URL(`${specifier}${suffix}`, context.parentURL);
    if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
  }
  return nextResolve(specifier, context);
} });
const policy = await import("../convex/lib/eventRetentionPolicy.ts");
const retention = await import("../convex/eventRetention.ts");
const bookings = await import("../convex/eventBookings.ts");
const at = value => Date.parse(value);
const now = at("2035-01-01T00:00:00Z");

function fixture() {
  const tables = {
    events: [{ _id: "event", date: at("2020-03-01T12:00:00Z"), endsAt: at("2020-03-02T00:00:00Z") }],
    registrations: [{ _id: "registration", eventId: "event", userId: "buyer", vehicleId: "car", paymentStatus: "completed", paymentRecordId: "payment", reservationId: "reservation", checkedIn: true, qrCodeData: "private-qr", rosterSearch: "private-name", createdAt: 1 }],
    eventPayments: [{ _id: "payment", eventId: "event", userId: "buyer", vehicleId: "car", reservationId: "reservation", registrationId: "registration", status: "paid", finalTransactionAt: at("2020-02-01T00:00:00Z"), amount: 4900, currency: "usd", stripePaymentId: "pi_test", createdAt: 1, updatedAt: 1 }],
    eventReservations: [{ _id: "reservation", eventId: "event", userId: "buyer", vehicleId: "car", registrationId: "registration", status: "paid", customerEmail: "private@example.com", eventName: "Private old event", vehicleName: "Private car", createdAt: 1, updatedAt: 1 }],
    eventIncidents: [], eventCheckinRequests: [], eventStaff: [], eventWaitlist: [], retentionHolds: [],
  };
  const scheduled = [];
  let sequence = 0;
  const query = table => {
    const predicates = [];
    const builder = { eq(field, value) { predicates.push(row => row[field] === value); return builder; } };
    const rows = () => (tables[table] ?? []).filter(row => predicates.every(fn => fn(row))).sort((a, b) => a._id.localeCompare(b._id));
    const q = { withIndex(_name, filter) { filter(builder); return q; },
      first: async () => rows()[0] ?? null, unique: async () => { assert.ok(rows().length <= 1); return rows()[0] ?? null; }, take: async count => rows().slice(0, count),
      paginate: async ({ numItems, cursor }) => {
        const remaining = rows().filter(row => cursor === null || row._id > cursor);
        const page = remaining.slice(0, numItems);
        return { page, isDone: remaining.length <= numItems, continueCursor: page.at(-1)?._id ?? cursor ?? "" };
      } };
    return q;
  };
  const ctx = { db: { query, get: async id => Object.values(tables).flat().find(row => row._id === id) ?? null,
    insert: async (table, fields) => { const id = `inserted-${++sequence}`; (tables[table] ??= []).push({ _id: id, ...fields }); return id; },
    patch: async (id, patch) => Object.assign(Object.values(tables).flat().find(row => row._id === id), patch),
    delete: async id => { for (const rows of Object.values(tables)) { const index = rows.findIndex(row => row._id === id); if (index >= 0) rows.splice(index, 1); } } },
    scheduler: { runAfter: async (...args) => scheduled.push(args) } };
  return { tables, ctx, scheduled,
    run: phase => retention.cleanup._handler(ctx, { phase, cursor: null }),
    hold: (table, recordId) => tables.retentionHolds.push({ _id: `hold-${table}-${recordId}`, table, recordId, reviewAt: 1 }) };
}
async function fiscal(fn, month = "12", day = "31") {
  const previous = [process.env.RETENTION_FISCAL_YEAR_END_MONTH, process.env.RETENTION_FISCAL_YEAR_END_DAY];
  if (month === undefined) delete process.env.RETENTION_FISCAL_YEAR_END_MONTH; else process.env.RETENTION_FISCAL_YEAR_END_MONTH = month;
  if (day === undefined) delete process.env.RETENTION_FISCAL_YEAR_END_DAY; else process.env.RETENTION_FISCAL_YEAR_END_DAY = day;
  try { await fn(); } finally {
    for (const [index, key] of ["RETENTION_FISCAL_YEAR_END_MONTH", "RETENTION_FISCAL_YEAR_END_DAY"].entries()) {
      if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index];
    }
  }
}

test("calendar-year financial cutoff includes the complete financial year and seven years", () => {
  const config = { month: 12, day: 31 };
  assert.equal(policy.paymentRetentionDeadline(at("2026-12-31T23:59:59.999Z"), config), at("2034-01-01T00:00:00Z"));
  assert.equal(policy.paymentRetentionDeadline(at("2027-01-01T00:00:00Z"), config), at("2035-01-01T00:00:00Z"));
  assert.equal(policy.paymentRetentionDeadline(at("2026-07-01T00:00:00Z"), { month: 6, day: 30 }), at("2034-07-01T00:00:00Z"));
});

test("missing or malformed financial configuration and unknown final transaction fail closed", () => {
  for (const env of [{}, { RETENTION_FISCAL_YEAR_END_MONTH: "12" }, { RETENTION_FISCAL_YEAR_END_MONTH: "13", RETENTION_FISCAL_YEAR_END_DAY: "1" }, { RETENTION_FISCAL_YEAR_END_MONTH: "2", RETENTION_FISCAL_YEAR_END_DAY: "29" }, { RETENTION_FISCAL_YEAR_END_MONTH: "6", RETENTION_FISCAL_YEAR_END_DAY: "31" }]) assert.equal(policy.fiscalYearEndFromEnvironment(env), null);
  assert.equal(policy.paymentRetentionDeadline(undefined, { month: 12, day: 31 }), null);
  assert.equal(policy.paymentRetentionDeadline(0, null), null);
  assert.equal(policy.paymentRetentionDeadline(8640000000000000, { month: 12, day: 31 }), null);
});

test("event retention uses a proven end/cancellation, including leap-day clamping", () => {
  assert.equal(policy.eventRetentionDeadline({ date: 1 }), null);
  assert.equal(policy.eventRetentionDeadline({ date: 10, endsAt: 9 }), null);
  assert.equal(policy.eventRetentionDeadline({ date: at("2024-02-29T12:00:00Z"), endsAt: at("2024-02-29T15:00:00Z") }), at("2025-02-28T15:00:00Z"));
  assert.equal(policy.eventRetentionDeadline({ date: at("2027-01-01T00:00:00Z"), cancelledAt: at("2026-04-01T00:00:00Z") }), at("2027-04-01T00:00:00Z"));
});

test("one-year attendance deletion detaches optional links while retaining essential payment data", async t => {
  t.mock.method(Date, "now", () => now);
  const f = fixture();
  await f.run("registrations");
  assert.equal(f.tables.registrations.length, 0);
  assert.equal(f.tables.eventPayments[0].registrationId, undefined);
  assert.equal(f.tables.eventPayments[0].amount, 4900);
  assert.equal(f.tables.eventReservations[0].registrationId, undefined);
  await f.run("reservations");
  assert.equal(f.tables.eventReservations[0].customerEmail, undefined);
  assert.equal(f.tables.eventReservations[0].vehicleName, undefined);
  assert.equal(f.tables.eventReservations[0].updatedAt, 1, "cleanup must not move financial clocks");
});

test("expired unpaid holds discard only confirmed no-payment releases after event retention", async t => {
  t.mock.method(Date, "now", () => now);
  for (const reason of ["waitlist_invitation_expired", "stripe_session_expired", "unbound_checkout_expired"]) {
    const f = fixture();
    f.tables.registrations = [];
    f.tables.eventPayments = [];
    Object.assign(f.tables.eventReservations[0], {
      status: "expired", lastError: reason, rulesSnapshot: "Private event rules",
      stripeSessionId: reason === "stripe_session_expired" ? "cs_expired" : undefined,
      checkoutCreateAttemptAt: reason === "unbound_checkout_expired" ? 1 : undefined,
    });
    await f.run("reservations");
    assert.equal(f.tables.eventReservations.length, 0, reason);
  }
  const untouched = fixture();
  untouched.tables.registrations = [];
  untouched.tables.eventPayments = [];
  Object.assign(untouched.tables.eventReservations[0], { status: "expired", lastError: undefined });
  await untouched.run("reservations");
  assert.equal(untouched.tables.eventReservations.length, 0);

  const uncertain = fixture();
  uncertain.tables.registrations = [];
  uncertain.tables.eventPayments = [];
  Object.assign(uncertain.tables.eventReservations[0], {
    status: "expired", lastError: "provider reconciliation failed", stripeSessionId: "cs_unknown",
  });
  await uncertain.run("reservations");
  assert.equal(uncertain.tables.eventReservations.length, 1, "unknown provider outcome preserves its reservation link");
  uncertain.tables.eventReservations[0].lastError = undefined;
  await uncertain.run("reservations");
  assert.equal(uncertain.tables.eventReservations.length, 1, "session without confirmed expiry remains protected");

  const unresolved = fixture();
  unresolved.tables.registrations = [];
  unresolved.tables.eventPayments = [];
  Object.assign(unresolved.tables.eventReservations[0], { status: "paid", lastError: "missing payment record" });
  await unresolved.run("reservations");
  assert.equal(unresolved.tables.eventReservations.length, 1, "missing paid evidence still needs reconciliation");
});

test("pending refunds, safety references and scoped holds protect attendance", async t => {
  t.mock.method(Date, "now", () => now);
  for (const protect of [f => { f.tables.eventPayments[0].status = "refund_pending"; }, f => f.tables.eventIncidents.push({ _id: "case", registrationId: "registration" }), f => f.hold("registrations", "registration"), f => f.hold("eventPayments", "payment"), f => f.hold("events", "event")]) {
    const f = fixture(); protect(f); await f.run("registrations"); assert.equal(f.tables.registrations.length, 1);
  }
});

test("an event-wide safety case retains related operational records until its own purge", async t => {
  t.mock.method(Date, "now", () => now);
  const f = fixture();
  f.tables.eventIncidents.push({ _id: "case", eventId: "event", status: "open" });
  f.tables.eventCheckinRequests.push({ _id: "checkin", eventId: "event", registrationId: "registration" });
  f.tables.eventStaff.push({ _id: "staff", eventId: "event" });
  f.tables.eventWaitlist.push({ _id: "waiting", eventId: "event" });
  for (const phase of ["checkins", "waitlist", "staff", "registrations", "reservations"]) await f.run(phase);
  for (const table of ["eventCheckinRequests", "eventWaitlist", "eventStaff", "registrations", "eventReservations"]) {
    assert.equal(f.tables[table].length, 1, `${table} survives the safety case`);
  }
  f.tables.eventIncidents = [];
  for (const phase of ["checkins", "waitlist", "staff", "registrations"]) await f.run(phase);
  for (const table of ["eventCheckinRequests", "eventWaitlist", "eventStaff", "registrations"]) {
    assert.equal(f.tables[table].length, 0, `${table} expires after case removal`);
  }
});

test("missing event-end evidence retains historical attendance", async t => {
  t.mock.method(Date, "now", () => now);
  const f = fixture(); delete f.tables.events[0].endsAt; await f.run("registrations");
  assert.equal(f.tables.registrations.length, 1);
});

test("financial expiry removes the last payment and its reservation atomically", async t => {
  const cutoff = at("2028-01-01T00:00:00Z"); let clock = cutoff - 1;
  t.mock.method(Date, "now", () => clock);
  await fiscal(async () => {
    const f = fixture(); await f.run("registrations");
    await f.run("payments"); assert.equal(f.tables.eventPayments.length, 1);
    clock = cutoff; await f.run("payments");
    assert.equal(f.tables.eventPayments.length, 0); assert.equal(f.tables.eventReservations.length, 0);
  });
});

test("unconfigured financial year, unknown settlement, reconciliation and holds prevent purge", async t => {
  t.mock.method(Date, "now", () => now);
  await fiscal(async () => {
    for (const protect of [f => { delete f.tables.eventPayments[0].finalTransactionAt; }, f => { f.tables.eventPayments[0].status = "refund_processing"; }, f => { f.tables.eventPayments[0].lastError = "reconcile"; }, f => f.hold("eventPayments", "payment"), f => f.hold("eventReservations", "reservation")]) {
      const f = fixture(); f.tables.registrations = []; f.tables.eventPayments[0].registrationId = undefined;
      f.tables.eventReservations[0].registrationId = undefined;
      protect(f); await f.run("payments"); assert.equal(f.tables.eventPayments.length, 1);
    }
  });
  await fiscal(async () => {
    const f = fixture(); await f.run("registrations"); await f.run("payments"); assert.equal(f.tables.eventPayments.length, 1);
  }, "", "");
});

test("a missing payment reservation retains the financial record for reconciliation", async t => {
  t.mock.method(Date, "now", () => now);
  await fiscal(async () => {
    const f = fixture();
    f.tables.registrations = [];
    f.tables.eventReservations = [];
    f.tables.eventPayments[0].registrationId = undefined;
    await f.run("payments");
    assert.equal(f.tables.eventPayments.length, 1);
  });
});

test("a more recent sibling payment keeps the group until all clocks expire", async t => {
  let clock = now;
  t.mock.method(Date, "now", () => clock);
  await fiscal(async () => {
    const f = fixture(); await f.run("registrations");
    f.tables.eventPayments.push({ ...f.tables.eventPayments[0], _id: "payment-new", finalTransactionAt: at("2034-01-01T00:00:00Z") });
    await f.run("payments"); assert.equal(f.tables.eventPayments.length, 2);
    assert.equal(f.tables.eventReservations.length, 1);
    clock = at("2042-01-01T00:00:00Z");
    f.hold("eventPayments", "payment-new");
    await f.run("payments"); assert.equal(f.tables.eventPayments.length, 2);
    f.tables.retentionHolds[0].releasedAt = clock;
    await f.run("payments"); assert.equal(f.tables.eventPayments.length, 0);
    assert.equal(f.tables.eventReservations.length, 0);
  });
});

test("bounded pages resume past earlier deletions without deleting protected check-ins", async t => {
  t.mock.method(Date, "now", () => now);
  const f = fixture();
  f.tables.eventCheckinRequests = Array.from({ length: 55 }, (_, i) => ({ _id: `checkin-${String(i).padStart(3, "0")}`, eventId: "event", registrationId: "registration" }));
  f.hold("eventCheckinRequests", "checkin-001");
  await f.run("checkins"); assert.equal(f.tables.eventCheckinRequests.length, 31);
  const continuation = f.scheduled.shift()[2]; assert.equal(continuation.phase, "checkins"); assert.equal(continuation.cursor, "checkin-024");
  await retention.cleanup._handler(f.ctx, continuation);
  await retention.cleanup._handler(f.ctx, f.scheduled.shift()[2]);
  assert.deepEqual(f.tables.eventCheckinRequests.map(row => row._id), ["checkin-001"]);
  await f.run("registrations"); assert.equal(f.tables.registrations.length, 1, "held check-in preserves its parent registration");
});

test("inconsistent legacy payment or reservation ownership is retained for reconciliation", async t => {
  t.mock.method(Date, "now", () => now);
  for (const corrupt of [f => { f.tables.eventPayments[0].userId = "another-person"; }, f => { f.tables.eventReservations[0].userId = "another-person"; }, f => { f.tables.eventReservations[0].registrationId = "another-registration"; }]) {
    const f = fixture(); corrupt(f); await f.run("registrations"); assert.equal(f.tables.registrations.length, 1);
  }
  await fiscal(async () => {
    const f = fixture(); await f.run("registrations"); f.tables.eventReservations[0].vehicleId = "another-car";
    await f.run("payments"); assert.equal(f.tables.eventPayments.length, 1); assert.equal(f.tables.eventReservations.length, 1);
  });
});


test("verified paid observation sets a conservative clock once; unknown legacy retries stay unknown", async t => {
  let clock = now;
  t.mock.method(Date, "now", () => clock);
  const f = fixture();
  f.tables.eventPayments = []; f.tables.registrations = [];
  Object.assign(f.tables.eventReservations[0], { status: "held", amount: 4900, currency: "usd", registrationId: undefined, lastError: "transient checkout timeout" });
  Object.assign(f.tables.events[0], { date: now + 86400000, endsAt: now + 2 * 86400000, capacity: 1, name: "Event" });
  f.tables.eventInventories = [{ _id: "inventory", eventId: "event", held: 1, confirmed: 0 }];
  f.tables.users = [{ _id: "buyer", name: "Buyer", notificationPreferences: { emailEnabled: false } }];
  f.tables.vehicles = [{ _id: "car", userId: "buyer", status: "approved" }];
  const args = { reservationId: "reservation", stripeSessionId: "cs_test", stripePaymentId: "pi_test", amount: 4900, currency: "usd", qrCodeData: "qr" };
  await bookings.recordPayment._handler(f.ctx, args);
  assert.equal(f.tables.eventPayments[0].finalTransactionAt, now);
  assert.equal(f.tables.eventReservations[0].lastError, undefined, "confirmed payment resolves the old hold error");
  clock = at("2037-01-01T00:00:00Z");
  await f.run("registrations");
  await f.run("reservations");
  assert.equal(f.tables.eventReservations[0].customerEmail, undefined, "stale hold error no longer blocks one-year PII cleanup");
  clock = now + 86400000;
  await bookings.recordPayment._handler(f.ctx, args);
  assert.equal(f.tables.eventPayments[0].finalTransactionAt, now);
  delete f.tables.eventPayments[0].finalTransactionAt;
  await bookings.recordPayment._handler(f.ctx, args);
  assert.equal(f.tables.eventPayments[0].finalTransactionAt, undefined);
});

test("only confirmed refund success advances the clock; pending, stale and duplicate observations do not", async t => {
  let clock = now;
  t.mock.method(Date, "now", () => clock);
  const f = fixture(); f.tables.registrations = []; f.tables.eventReservations = [];
  const row = f.tables.eventPayments[0]; const original = row.finalTransactionAt;
  Object.assign(row, { registrationId: undefined, status: "refund_processing", leaseToken: "lease", lastError: "previous refund timeout" });
  const args = { paymentRecordId: "payment", stripeRefundId: "re_test", status: "succeeded", leaseToken: "stale" };
  await bookings.completeRefund._handler(f.ctx, args); assert.equal(row.finalTransactionAt, original);
  await bookings.completeRefund._handler(f.ctx, { ...args, leaseToken: "lease", status: "pending" }); assert.equal(row.finalTransactionAt, original);
  assert.equal(row.lastError, "previous refund timeout", "pending refund keeps its reconciliation history");
  Object.assign(row, { status: "refund_processing", leaseToken: "lease" });
  await bookings.completeRefund._handler(f.ctx, { ...args, leaseToken: "lease" }); assert.equal(row.finalTransactionAt, now);
  assert.equal(row.lastError, undefined, "successful refund resolves the previous error");
  clock += 86400000;
  await bookings.completeRefund._handler(f.ctx, { ...args, leaseToken: "lease" }); assert.equal(row.finalTransactionAt, now);
});

test("successful refund clears stale payment and reservation errors before one-year PII cleanup", async t => {
  t.mock.method(Date, "now", () => now);
  const f = fixture();
  f.tables.eventInventories = [{ _id: "inventory", eventId: "event", held: 0, confirmed: 1 }];
  f.tables.users = [{ _id: "buyer", email: "private@example.com", notificationPreferences: { emailEnabled: false } }];
  Object.assign(f.tables.registrations[0], { paymentStatus: "refund_pending" });
  Object.assign(f.tables.eventPayments[0], { status: "refund_processing", leaseToken: "lease", lastError: "previous refund timeout" });
  Object.assign(f.tables.eventReservations[0], { lastError: "previous checkout timeout" });
  await bookings.completeRefund._handler(f.ctx, {
    paymentRecordId: "payment", stripeRefundId: "re_test", status: "succeeded", leaseToken: "lease",
  });
  assert.equal(f.tables.eventPayments[0].status, "refunded");
  assert.equal(f.tables.eventPayments[0].lastError, undefined);
  assert.equal(f.tables.eventReservations[0].status, "refunded");
  assert.equal(f.tables.eventReservations[0].lastError, undefined);
  await f.run("registrations");
  await f.run("reservations");
  assert.equal(f.tables.registrations.length, 0);
  assert.equal(f.tables.eventReservations[0].customerEmail, undefined);
  assert.equal(f.tables.eventPayments.length, 1, "financial record keeps its independent seven-year clock");
});

test("verified legacy migration uses observation time and never its old creation timestamp", async t => {
  t.mock.method(Date, "now", () => now);
  for (const pending of [false, true]) {
    const f = fixture(); f.tables.eventPayments = []; f.tables.eventReservations = [];
    Object.assign(f.tables.registrations[0], { paymentRecordId: undefined, reservationId: undefined, stripePaymentId: "cs_legacy", paymentStatus: pending ? "refund_pending" : "completed" });
    f.tables.users = [{ _id: "buyer" }]; f.tables.vehicles = [{ _id: "car" }];
    await bookings.linkLegacyPayment._handler(f.ctx, { registrationId: "registration", stripeSessionId: "cs_legacy", stripePaymentId: "pi_legacy", amount: 4900, currency: "usd", metadataUserId: "buyer", metadataEventId: "event", metadataVehicleId: "car" });
    assert.equal(f.tables.eventPayments[0].finalTransactionAt, pending ? undefined : now);
    assert.equal(f.tables.eventPayments[0].createdAt, 1);
  }
});


test("legacy registration that is the sole payment record survives attendance expiry", async t => {
  t.mock.method(Date, "now", () => now);
  const f = fixture(); f.tables.eventPayments = [];
  Object.assign(f.tables.registrations[0], { paymentRecordId: undefined, stripePaymentId: "cs_unmigrated" });
  await f.run("registrations"); assert.equal(f.tables.registrations.length, 1);
});

test("reservation projections remain intact while linked payment is held or unresolved", async t => {
  t.mock.method(Date, "now", () => now);
  for (const protect of [f => f.hold("eventPayments", "payment"), f => { f.tables.eventPayments[0].status = "refund_pending"; }, f => { f.tables.eventReservations[0].lastError = "reconcile"; }]) {
    const f = fixture(); f.tables.registrations = [];
    protect(f); await f.run("reservations");
    assert.equal(f.tables.eventReservations[0].customerEmail, "private@example.com");
  }
});
