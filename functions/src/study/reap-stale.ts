// functions/src/study/reap-stale.ts — a Study file or write-up whose task died (container killed, deadline hit) or was never
// delivered would say "Reading…" forever. Cross-tenant by nature: it only flips stuck rows to failed and writes no
// new data.
import type { SupabaseClient } from "@supabase/supabase-js"
import { STUDY_NEVER_STARTED_MS, WRITING_TOOK_TOO_LONG } from "./run-write-up.js"

export { STUDY_NEVER_STARTED_MS }

/** A started read older than this is dead: above the task's 30-minute deadline, so a live read is never reaped. */
export const STUDY_STALE_MS = 40 * 60_000
// STUDY_NEVER_STARTED_MS (6 hours): a file or write-up queued this long ago that no task ever started, so the queue
// lost it. Long, because each queue runs two at a time.
export const TOOK_TOO_LONG = "This took too long. Press Try again."
export const NEVER_STARTED = "We couldn't start reading this file. Press Try again."
/** The same sentence as GENERATE_START_FAILED in lib/study/start-generating.ts. */
export const WRITING_NEVER_STARTED = "We couldn't start writing this. Press Try again."

export async function reapStaleStudyFiles(
  supabase: SupabaseClient,
  now: Date = new Date(),
): Promise<{ reaped: number; ids: string[] }> {
  const before = (ms: number) => new Date(now.getTime() - ms).toISOString()
  const fail = (reason: string) => ({ status: "failed", status_reason: reason, processed_at: now.toISOString() })

  const dead = await supabase
    .from("study_files")
    .update(fail(TOOK_TOO_LONG))
    .eq("status", "processing")
    .lt("processing_started_at", before(STUDY_STALE_MS))
    .select("id, business_id")
  if (dead.error) throw new Error(`[study] reaping stale files failed: ${dead.error.message}`)

  const lost = await supabase
    .from("study_files")
    .update(fail(NEVER_STARTED))
    .eq("status", "processing")
    .is("processing_started_at", null)
    .lt("processing_queued_at", before(STUDY_NEVER_STARTED_MS))
    .select("id, business_id")
  if (lost.error) throw new Error(`[study] reaping never-started files failed: ${lost.error.message}`)

  const ids = [...(dead.data ?? []), ...(lost.data ?? [])].map((r) => (r as { id: string }).id)
  return { reaped: ids.length, ids }
}

/**
 * A write-up being written that nothing has saved to for 40 minutes: its 25-minute limit has long passed. One still
 * waiting gets as long as a file does, because others may be ahead of it in the queue. Its updated_at is when it was
 * started, since nothing touches it while it waits: a topic page's check is refused then (setStudyTopicCheck in
 * lib/db/study-outputs.ts), because any write moves updated_at.
 */
export async function reapStaleStudyOutputs(
  supabase: SupabaseClient,
  now: Date = new Date(),
): Promise<{ reaped: number; ids: string[] }> {
  const ids: string[] = []
  for (const { status, olderThanMs, reason } of [
    { status: "generating", olderThanMs: STUDY_STALE_MS, reason: WRITING_TOOK_TOO_LONG },
    { status: "queued", olderThanMs: STUDY_NEVER_STARTED_MS, reason: WRITING_NEVER_STARTED },
  ]) {
    const { data, error } = await supabase
      .from("study_outputs")
      .update({ status: "failed", error: reason })
      .eq("status", status)
      .lt("updated_at", new Date(now.getTime() - olderThanMs).toISOString())
      .select("id, business_id")
    if (error) throw new Error(`[study] reaping stale write-ups failed: ${error.message}`)
    ids.push(...(data ?? []).map((r) => (r as { id: string }).id))
  }
  return { reaped: ids.length, ids }
}

/**
 * Both Study reapers, each on its own: one that throws is logged and noted, and the other still runs. Never throws,
 * so Study cannot mark the AI-job reaper's cron run failed (functions/src/index.ts, reapStaleAiJobsCron).
 */
export async function reapStaleStudy(
  supabase: SupabaseClient,
  now: Date = new Date(),
): Promise<Record<"study" | "studyOutputs", { reaped: number; ids: string[] } | { error: string }>> {
  const each = async (what: string, reap: typeof reapStaleStudyFiles) => {
    try {
      return await reap(supabase, now)
    } catch (err) {
      console.error(`[study] ${what} failed`, err)
      return { error: (err as Error).message }
    }
  }
  return {
    study: await each("reaping stuck files", reapStaleStudyFiles),
    studyOutputs: await each("reaping stuck write-ups", reapStaleStudyOutputs),
  }
}
