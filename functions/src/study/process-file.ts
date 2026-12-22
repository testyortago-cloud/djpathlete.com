// functions/src/study/process-file.ts — read one Study file and record how it went. The Cloud Tasks function
// (studyProcessFileTask) and the dev-clone runner (scripts/study-process-local.ts) both call this, with their own
// Supabase client: deployed functions read PRODUCTION, so dev can only exercise this core through the runner.
import type { SupabaseClient } from "@supabase/supabase-js"
import { studyFailureReason } from "./failure-reason.js"

/** TWIN of StudyFileKind in lib/validators/study.ts (functions/ cannot import lib/). Keep the two identical. */
export type StudyFileKind = "pdf" | "document" | "image" | "video" | "loom"

export interface StudyFileRow {
  id: string
  business_id: string
  course_id: string
  kind: StudyFileKind
  status: string
  storage_path: string | null
  source_url: string | null
  original_name: string
  mime: string | null
}

/**
 * A reader writes its own outputs (study/<biz>/<course>/<file>/pages.json and pages/<n>.webp) and answers how many
 * words it found, and how many pages the file has (null when pages do not apply, e.g. a Word document).
 * `startedAt` (ms) is when this run began, for a reader that must stop before the task's 30 minutes are up.
 */
export type StudyReader = (ctx: { supabase: SupabaseClient; file: StudyFileRow; startedAt?: number }) => Promise<{
  words: number
  pageCount?: number | null
  /** How long the recording is, for a Loom or a video. Written beside page_count. */
  durationSeconds?: number | null
  /** The reader's own plain reason the file can't be read (a Loom pasted without times); the file ends unreadable. */
  unreadableReason?: string
}>

/**
 * Imported on use, so the core (and its tests) never load mupdf's WebAssembly unless a PDF is actually being read.
 * A video's reader is its first stage (the transcript); its pictures are a second task (video-frames.ts).
 */
export const STUDY_READERS: Partial<Record<StudyFileKind, StudyReader>> = {
  pdf: async (ctx) => (await import("./read-pdf.js")).readPdf(ctx),
  document: async (ctx) => (await import("./read-docx.js")).readDocument(ctx),
  image: async (ctx) => (await import("./read-image.js")).readImage(ctx),
  loom: async (ctx) => (await import("./read-loom.js")).readLoom(ctx),
  video: async (ctx) => (await import("./read-video.js")).readVideo(ctx),
}

/**
 * Cuts a read file into passages (index-file.ts). Imported on use, like the readers. `token` is this run's: the
 * passages are replaced or cleared only while it is still the file's run.
 */
export type StudyIndexer = (
  supabase: SupabaseClient,
  ids: { businessId: string; fileId: string },
  token?: string,
) => Promise<{ passages: number; costUsd: number }>
export const STUDY_INDEXER: StudyIndexer = async (...args) => (await import("./index-file.js")).indexStudyFile(...args)
const clearChunks: StudyIndexer = async (supabase, ids, token) => {
  await (await import("./index-file.js")).clearStudyChunks(supabase, ids, token)
  return { passages: 0, costUsd: 0 }
}

export const MIN_READABLE_WORDS = 50
/** A screenshot of a diagram can be short: an image is unreadable only when the model found almost nothing. */
export const MIN_READABLE_IMAGE_WORDS = 5
export const NO_READER = "This kind of file can't be read yet."
export const NO_TEXT = "We couldn't find enough text to read in this file. Add a copy that is easier to read."
/** A Loom has no copy to add: its button is "Paste again". */
export const NO_WORDS =
  "We couldn't find enough words in this transcript. Copy all of it from Loom, then press Paste again."

export type StudyOutcome = "ready" | "unreadable" | "failed" | "skipped"

export async function processStudyFile(
  supabase: SupabaseClient,
  { businessId, fileId }: { businessId: string; fileId: string },
  readers: Partial<Record<StudyFileKind, StudyReader>> = STUDY_READERS,
  indexer: StudyIndexer = STUDY_INDEXER,
): Promise<StudyOutcome> {
  const startedAt = Date.now()
  const { data, error } = await supabase
    .from("study_files")
    .select("id, business_id, course_id, kind, status, storage_path, source_url, original_name, mime")
    .eq("id", fileId)
    .maybeSingle()
  if (error) throw new Error(`[study] could not read file ${fileId}: ${error.message}`)
  const file = data as StudyFileRow | null
  if (!file || file.business_id !== businessId) {
    // Never touch another business's row: a task naming the wrong business is dropped, not "corrected".
    console.log(`[study] file ${fileId} not found in business ${businessId}, skipping`)
    return "skipped"
  }
  if (file.status !== "processing") return "skipped" // a duplicate task, or one Darren already retried

  // Start: stamp processing_started_at only if no other run has. The stamp is this run's token: Try again resets
  // it to null (lib/db/study-files.ts claim), so an older run can neither start a second paid read nor overwrite
  // a newer result. The reaper's 40-minute clock starts here, not at the click (a queued file is not running).
  const token = new Date().toISOString()
  const started = await supabase
    .from("study_files")
    .update({ processing_started_at: token })
    .eq("business_id", businessId)
    .eq("id", fileId)
    .eq("status", "processing")
    .is("processing_started_at", null)
    .select("id")
  if (started.error) throw new Error(`[study] could not start file ${fileId}: ${started.error.message}`)
  if (!started.data?.length) {
    console.log(`[study] file ${fileId} already started by another run or reset, skipping`)
    return "skipped"
  }

  let outcome: Exclude<StudyOutcome, "skipped">
  let reason: string | null
  let pageCount: number | null | undefined
  let durationSeconds: number | null | undefined
  const reader = readers[file.kind]
  if (!reader) {
    outcome = "failed"
    reason = NO_READER
  } else {
    try {
      const result = await reader({ supabase, file, startedAt })
      pageCount = result.pageCount
      durationSeconds = result.durationSeconds
      const min = file.kind === "image" ? MIN_READABLE_IMAGE_WORDS : MIN_READABLE_WORDS
      ;[outcome, reason] = result.unreadableReason
        ? ["unreadable", result.unreadableReason]
        : result.words < min
          ? ["unreadable", file.kind === "loom" ? NO_WORDS : NO_TEXT]
          : ["ready", null]
    } catch (err) {
      console.error(`[study] reading file ${fileId} failed`, err)
      outcome = "failed"
      reason = studyFailureReason(err)
    }
  }

  // A ready file is cut into passages before it is marked ready, so a ready file is always searchable. Any other
  // outcome clears the passages of an earlier reading: an unreadable or failed file has none.
  try {
    if (outcome === "ready") {
      const indexed = await indexer(supabase, { businessId, fileId }, token)
      console.log(`[study] file ${fileId}: ${indexed.passages} passage(s), index cost $${indexed.costUsd.toFixed(5)}`)
    } else {
      await clearChunks(supabase, { businessId, fileId }, token)
    }
  } catch (err) {
    console.error(`[study] indexing file ${fileId} failed`, err)
    if (outcome === "ready") {
      outcome = "failed"
      reason = studyFailureReason(err)
      // A failed file has no passages: not the earlier reading's (embedding or tagging threw before the replace),
      // and not this one's (saving pages.json threw after the insert).
      await clearChunks(supabase, { businessId, fileId }, token).catch((e) =>
        console.error(`[study] clearing passages of failed file ${fileId} failed`, e),
      )
    }
  }

  const write = await supabase
    .from("study_files")
    .update({
      status: outcome,
      status_reason: reason,
      processed_at: new Date().toISOString(),
      // Only a read that finished says how many pages there are; a failed one leaves the column alone.
      ...(pageCount !== undefined ? { page_count: pageCount } : {}),
      ...(durationSeconds !== undefined ? { duration_seconds: durationSeconds } : {}),
    })
    .eq("business_id", businessId)
    .eq("id", fileId)
    .eq("status", "processing")
    .eq("processing_started_at", token)
    .select("id")
  if (write.error) throw new Error(`[study] could not record ${outcome} for file ${fileId}: ${write.error.message}`)
  if (!write.data?.length) {
    console.log(`[study] file ${fileId} was reset or reaped while reading; ${outcome} not recorded`)
    return "skipped"
  }
  return outcome
}
