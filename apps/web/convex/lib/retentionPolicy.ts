// UTC calendar deadlines preserve time of day and clamp leap-day anniversaries.
export function calendarYearsAfter(timestamp: number, years: number) {
  if (!Number.isFinite(timestamp) || !Number.isInteger(years) || years < 0) throw new Error("Invalid retention deadline");
  const date = new Date(timestamp);
  const month = date.getUTCMonth(), day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), month + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.getTime();
}
export const EXPORT_MAX_AGE_MS = 30 * 86_400_000;
export const RETENTION_PAGE_SIZE = 30;
export function isDue(timestamp: number | undefined, years: number, now: number) {
  return timestamp !== undefined && Number.isFinite(timestamp) && timestamp <= now && calendarYearsAfter(timestamp, years) <= now;
}
