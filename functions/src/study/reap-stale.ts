// functions/src/study/reap-stale.ts — a Study file whose task died (container killed, deadline hit) would say
// "Reading…" forever. Cross-tenant by nature: it only flips stuck rows to failed and writes no new data.
import type { SupabaseClient } from "@supabase/supabase-js"

/** Above the task's 30-minute deadline, so a live read is never reaped. */
export const STUDY_STALE_MS = 40 * 60_000
export const TOOK_TOO_LONG = "This took too long. Press Try again."

export async function reapStaleStudyFiles(
  supabase: SupabaseClient,
  now: Date = new Date(),
): Promise<{ reaped: number; ids: string[] }> {
  const cutoff = new Date(now.getTime() - STUDY_STALE_MS).toISOString()
  const { data, error } = await supabase
    .from("study_files")
    .update({ status: "failed", status_reason: TOOK_TOO_LONG, processed_at: now.toISOString() })
    .eq("status", "processing")
    .lt("processing_started_at", cutoff)
    .select("id, business_id")
  if (error) throw new Error(`[study] reaping stale files failed: ${error.message}`)
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id)
  return { reaped: ids.length, ids }
}
