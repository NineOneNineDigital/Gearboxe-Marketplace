/** Retention dates use UTC calendar boundaries, never approximate year lengths. */
export function addRetentionYears(timestamp: number, years: number): number | null {
  if (!Number.isFinite(timestamp) || !Number.isInteger(years) || years < 0) return null;
  const original = new Date(timestamp);
  if (!Number.isFinite(original.getTime())) return null;
  const year = original.getUTCFullYear() + years;
  const month = original.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const deadline = Date.UTC(year, month, Math.min(original.getUTCDate(), lastDay), original.getUTCHours(),
    original.getUTCMinutes(), original.getUTCSeconds(), original.getUTCMilliseconds());
  return Number.isFinite(deadline) ? deadline : null;
}

export type FiscalYearEnd = { month: number; day: number };
export function fiscalYearEndFromEnvironment(env: {
  RETENTION_FISCAL_YEAR_END_MONTH?: string;
  RETENTION_FISCAL_YEAR_END_DAY?: string;
}): FiscalYearEnd | null {
  const monthText = env.RETENTION_FISCAL_YEAR_END_MONTH;
  const dayText = env.RETENTION_FISCAL_YEAR_END_DAY;
  if (!monthText || !dayText || !/^\d{1,2}$/.test(monthText) || !/^\d{1,2}$/.test(dayText)) return null;
  const month = Number(monthText), day = Number(dayText);
  // February 29 cannot define a recurring annual end date without another rule.
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(2001, month, 0)).getUTCDate()) return null;
  return { month, day };
}

export function paymentRetentionDeadline(finalTransactionAt: number | undefined, fiscalYearEnd: FiscalYearEnd | null): number | null {
  if (finalTransactionAt === undefined || !Number.isFinite(finalTransactionAt) || !fiscalYearEnd) return null;
  const validated = fiscalYearEndFromEnvironment({ RETENTION_FISCAL_YEAR_END_MONTH: String(fiscalYearEnd.month), RETENTION_FISCAL_YEAR_END_DAY: String(fiscalYearEnd.day) });
  if (!validated) return null;
  const date = new Date(finalTransactionAt);
  if (!Number.isFinite(date.getTime())) return null;
  let year = date.getUTCFullYear();
  const exclusiveEnd = Date.UTC(year, validated.month - 1, validated.day + 1);
  if (finalTransactionAt >= exclusiveEnd) year++;
  // Keep the entire financial year plus seven complete calendar years.
  const deadline = Date.UTC(year + 7, validated.month - 1, validated.day + 1);
  return Number.isFinite(deadline) ? deadline : null;
}

export function eventRetentionDeadline(event: { date: number; endsAt?: number; cancelledAt?: number } | null): number | null {
  if (!event) return null;
  const end = event.cancelledAt ?? event.endsAt;
  if (end === undefined || !Number.isFinite(end) || (event.cancelledAt === undefined && end < event.date)) return null;
  return addRetentionYears(end, 1);
}

export function paymentIsSettled(payment: { status: string; refundStatus?: string; lastError?: string; leaseToken?: string }) {
  return (payment.status === "paid" || payment.status === "refunded") &&
    (!payment.refundStatus || payment.refundStatus === "succeeded") && !payment.lastError && !payment.leaseToken;
}
