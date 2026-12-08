import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { isRecordHeld } from "./lib/retentionHolds";
import { eventRetentionDeadline, fiscalYearEndFromEnvironment, paymentIsSettled, paymentRetentionDeadline } from "./lib/eventRetentionPolicy";

const phases = ["checkins", "waitlist", "staff", "registrations", "payments", "reservations"] as const;
const phaseValidator = v.union(...phases.map(phase => v.literal(phase)));

async function eventDue(ctx: MutationCtx, eventId: Id<"events">, now: number) {
  const event = await ctx.db.get(eventId);
  const deadline = eventRetentionDeadline(event);
  if (deadline === null || deadline > now || await isRecordHeld(ctx, "events", eventId)) return false;
  // An incident without a registration can depend on the event-wide attendance record.
  // Keep that context until the incident completes its own safety retention clock.
  return !await ctx.db.query("eventIncidents")
    .withIndex("by_event_registration", q => q.eq("eventId", eventId).eq("registrationId", undefined))
    .first();
}

async function registrationProtected(ctx: MutationCtx, id: Id<"registrations">) {
  if (await isRecordHeld(ctx, "registrations", id)) return true;
  // Case evidence has its own lifecycle; never erase a referenced admission record.
  return !!await ctx.db.query("eventIncidents").withIndex("by_registration", q => q.eq("registrationId", id)).first();
}

async function clearRegistration(ctx: MutationCtx, row: Doc<"registrations">) {
  // An unmigrated legacy registration may be the only financial record.
  if (row.stripePaymentId && !row.paymentRecordId) return;
  if (["pending", "refund_pending"].includes(row.paymentStatus) || row.legacyMigrationError ||
      await registrationProtected(ctx, row._id)) return;
  if (await ctx.db.query("eventCheckinRequests").withIndex("by_registration", q => q.eq("registrationId", row._id)).first()) return;
  const payments = await ctx.db.query("eventPayments").withIndex("by_registration", q => q.eq("registrationId", row._id)).take(21);
  if (payments.length > 20) return; // Bounded transactions; unusual legacy links require reconciliation.
  if (row.paymentRecordId && !payments.some(payment => payment._id === row.paymentRecordId)) return;
  for (const payment of payments) if (payment.eventId !== row.eventId || payment.userId !== row.userId ||
      payment.vehicleId !== row.vehicleId || !paymentIsSettled(payment) || await isRecordHeld(ctx, "eventPayments", payment._id)) return;
  const reservation = row.reservationId ? await ctx.db.get(row.reservationId) : null;
  if (reservation && (reservation.eventId !== row.eventId || reservation.userId !== row.userId ||
      reservation.vehicleId !== row.vehicleId || reservation.registrationId && reservation.registrationId !== row._id ||
      await isRecordHeld(ctx, "eventReservations", reservation._id) ||
      !["paid", "refunded", "expired", "cancelled"].includes(reservation.status))) return;
  for (const payment of payments) await ctx.db.patch(payment._id, { registrationId: undefined });
  if (reservation?.registrationId === row._id) await ctx.db.patch(reservation._id, { registrationId: undefined });
  await ctx.db.delete(row._id);
}

async function clearPayment(ctx: MutationCtx, row: Doc<"eventPayments">, now: number) {
  if (!await ctx.db.get(row._id)) return; // A prior row in this page may have removed its shared group.
  const deadline = paymentRetentionDeadline(row.finalTransactionAt, fiscalYearEndFromEnvironment({
    RETENTION_FISCAL_YEAR_END_MONTH: process.env.RETENTION_FISCAL_YEAR_END_MONTH,
    RETENTION_FISCAL_YEAR_END_DAY: process.env.RETENTION_FISCAL_YEAR_END_DAY,
  }));
  if (deadline === null || deadline > now || !paymentIsSettled(row) ||
      await isRecordHeld(ctx, "eventPayments", row._id) || await isRecordHeld(ctx, "events", row.eventId)) return;
  // Admission data must be processed first; its safety/hold checks are stronger.
  if (row.registrationId && await ctx.db.get(row.registrationId)) return;
  const reservation = await ctx.db.get(row.reservationId);
  if (!reservation) return; // Missing financial linkage needs operator reconciliation.
  if (reservation.eventId !== row.eventId || reservation.userId !== row.userId ||
      reservation.vehicleId !== row.vehicleId || reservation.lastError || await isRecordHeld(ctx, "eventReservations", reservation._id) ||
      !["paid", "refunded", "expired", "cancelled"].includes(reservation.status) ||
      reservation.registrationId && await ctx.db.get(reservation.registrationId)) return;
  if (await ctx.db.query("eventWaitlist").withIndex("by_reservation", q => q.eq("reservationId", reservation._id)).first()) return;
  const siblings = await ctx.db.query("eventPayments").withIndex("by_reservation", q => q.eq("reservationId", row.reservationId)).take(21);
  if (siblings.length > 20) return;
  const fiscalEnd = fiscalYearEndFromEnvironment({
    RETENTION_FISCAL_YEAR_END_MONTH: process.env.RETENTION_FISCAL_YEAR_END_MONTH,
    RETENTION_FISCAL_YEAR_END_DAY: process.env.RETENTION_FISCAL_YEAR_END_DAY,
  });
  for (const sibling of siblings) {
    const siblingDeadline = paymentRetentionDeadline(sibling.finalTransactionAt, fiscalEnd);
    if (sibling.eventId !== row.eventId || sibling.userId !== row.userId || sibling.vehicleId !== row.vehicleId ||
        siblingDeadline === null || siblingDeadline > now || !paymentIsSettled(sibling) ||
        await isRecordHeld(ctx, "eventPayments", sibling._id) ||
        sibling.registrationId && await ctx.db.get(sibling.registrationId)) return;
  }
  // A shared reservation can replay any of its provider callbacks. Retain the
  // complete group until every payment is due, then remove it atomically.
  for (const sibling of siblings) await ctx.db.delete(sibling._id);
  await ctx.db.delete(reservation._id);
}

async function clearReservation(ctx: MutationCtx, row: Doc<"eventReservations">) {
  if (!["paid", "refunded", "expired", "cancelled"].includes(row.status) ||
      await isRecordHeld(ctx, "eventReservations", row._id)) return;
  if (row.registrationId && await ctx.db.get(row.registrationId)) return;
  if (await ctx.db.query("eventWaitlist").withIndex("by_reservation", q => q.eq("reservationId", row._id)).first()) return;
  const payments = await ctx.db.query("eventPayments").withIndex("by_reservation", q => q.eq("reservationId", row._id)).take(21);
  if (payments.length > 20) return;
  // Only proven no-payment expiries lack a financial clock. Unknown errors and
  // provider sessions without a confirmed expiry still need reconciliation.
  const confirmedNoPayment = row.status === "expired" && !payments.length &&
    (["stripe_session_expired", "unbound_checkout_expired", "waitlist_invitation_expired"].includes(row.lastError ?? "") ||
      (!row.lastError && !row.stripeSessionId && row.checkoutCreateAttemptAt === undefined));
  if (confirmedNoPayment) {
    await ctx.db.delete(row._id);
    return;
  }
  if (row.lastError) return;
  for (const payment of payments) if (payment.eventId !== row.eventId || payment.userId !== row.userId ||
      payment.vehicleId !== row.vehicleId || !paymentIsSettled(payment) || await isRecordHeld(ctx, "eventPayments", payment._id)) return;
  // Financial references and rules evidence remain until the financial clock.
  // Missing paid records are preserved for operator reconciliation, not guessed.
  await ctx.db.patch(row._id, { customerEmail: undefined, eventName: undefined, vehicleName: undefined,
    checkoutUrl: undefined });
}

/** Daily bounded sweep. Legacy rows without proven dates fail closed. */
export const cleanup = internalMutation({
  args: { phase: phaseValidator, cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { phase, cursor }) => {
    const now = Date.now();
    let isDone: boolean, continueCursor: string;
    if (phase === "checkins") {
      const page = await ctx.db.query("eventCheckinRequests").paginate({ cursor, numItems: 25 });
      for (const row of page.page) if (await eventDue(ctx, row.eventId, now) &&
          !await isRecordHeld(ctx, "eventCheckinRequests", row._id) && !await registrationProtected(ctx, row.registrationId)) await ctx.db.delete(row._id);
      ({ isDone, continueCursor } = page);
    } else if (phase === "waitlist") {
      const page = await ctx.db.query("eventWaitlist").paginate({ cursor, numItems: 25 });
      for (const row of page.page) {
        if (!await eventDue(ctx, row.eventId, now) || await isRecordHeld(ctx, "eventWaitlist", row._id)) continue;
        const reservation = row.reservationId ? await ctx.db.get(row.reservationId) : null;
        if (reservation && (reservation.eventId !== row.eventId || reservation.userId !== row.userId ||
            reservation.vehicleId !== row.vehicleId || await isRecordHeld(ctx, "eventReservations", reservation._id) ||
            !["paid", "refunded", "expired", "cancelled"].includes(reservation.status) ||
            reservation.registrationId && await registrationProtected(ctx, reservation.registrationId))) continue;
        if (reservation?.waitlistId === row._id) await ctx.db.patch(reservation._id, { waitlistId: undefined });
        await ctx.db.delete(row._id);
      }
      ({ isDone, continueCursor } = page);
    } else if (phase === "staff") {
      const page = await ctx.db.query("eventStaff").paginate({ cursor, numItems: 25 });
      for (const row of page.page) if (await eventDue(ctx, row.eventId, now) && !await isRecordHeld(ctx, "eventStaff", row._id)) await ctx.db.delete(row._id);
      ({ isDone, continueCursor } = page);
    } else if (phase === "registrations") {
      const page = await ctx.db.query("registrations").paginate({ cursor, numItems: 10 });
      for (const row of page.page) if (await eventDue(ctx, row.eventId, now)) await clearRegistration(ctx, row);
      ({ isDone, continueCursor } = page);
    } else if (phase === "payments") {
      const page = await ctx.db.query("eventPayments").paginate({ cursor, numItems: 20 });
      for (const row of page.page) await clearPayment(ctx, row, now);
      ({ isDone, continueCursor } = page);
    } else {
      const page = await ctx.db.query("eventReservations").paginate({ cursor, numItems: 20 });
      for (const row of page.page) if (await eventDue(ctx, row.eventId, now)) await clearReservation(ctx, row);
      ({ isDone, continueCursor } = page);
    }
    const next = isDone ? phases[phases.indexOf(phase) + 1] : phase;
    if (next) await ctx.scheduler.runAfter(0, internal.eventRetention.cleanup, { phase: next, cursor: isDone ? null : continueCursor });
  },
});
