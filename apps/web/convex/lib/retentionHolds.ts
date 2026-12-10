import type { MutationCtx, QueryCtx } from "../_generated/server";
import { retentionTableNames } from "./retentionSchema";
export async function isRecordHeld(ctx: MutationCtx | QueryCtx, table: string, recordId: string) {
  if (!retentionTableNames.includes(table as typeof retentionTableNames[number])) throw new Error("Unsupported retention table");
  // A missed review date is an operator alert, never permission to delete evidence.
  return !!await ctx.db.query("retentionHolds").withIndex("by_record", q => q.eq("table", table as typeof retentionTableNames[number]).eq("recordId", recordId).eq("releasedAt", undefined)).first();
}
