// lib/study/start-processing.ts — what the two "read" routes share: which files may be sent, and sending the
// ones already claimed (claimStudyFilesForProcessing) to the studyProcessFileTask queue.
import { enqueueStudyFileTask } from "@/lib/ai-task-queue"
import { clearStudyChunksForFile } from "@/lib/db/study-chunks"
import { STUDY_READABLE_FROM, updateStudyFile, type StudyFile } from "@/lib/db/study-files"
import { createServiceRoleClient } from "@/lib/supabase"

export const BEING_READ = "This file is already being read. Wait until it is done."
export const START_FAILED = "We couldn't start reading this file. Press Try again."

const DEV_CLONE_HOST = "anjvztjiokcgiyhobknq.supabase.co"

/**
 * The deployed task reads PRODUCTION, so a task enqueued from a dev server would look for a file that is not
 * there. On the dev clone the row is left as it is for the local runner (scripts/study-process-local.ts, or
 * scripts/study-generate-local.ts for a write-up) instead.
 */
export function pointsAtDevClone(): boolean {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname === DEV_CLONE_HOST
  } catch {
    return false
  }
}

/** Why this file cannot be sent to be read, in Darren's words; null when it can. */
export function processRefusal(file: Pick<StudyFile, "kind" | "status">): string | null {
  if (file.status === "processing") return BEING_READ
  // A Loom is read from the transcript Darren pastes (PUT files/[id]/transcript). One still "uploaded" has none, so
  // neither "Read files" nor Try again sends it; a failed or unreadable one has its transcript and can be re-read.
  if (file.kind === "loom" && file.status === "uploaded") return "Paste the transcript first."
  if (file.status === "uploading") return "This file isn't uploaded yet."
  if (!STUDY_READABLE_FROM.includes(file.status)) return "This file has already been read. Refresh the page to open it."
  return null
}

/**
 * What "Read files" (the whole course) claims from. Never an unreadable file: it would pay for the same reading and get
 * the same answer, every press. Its own row's Try again still sends it.
 */
export const COURSE_READS_FROM: StudyFile["status"][] = ["uploaded", "failed"]

/** Whether "Read files" sends this file; the button counts the same files. */
export const readFilesSends = (file: Pick<StudyFile, "kind" | "status">): boolean =>
  !processRefusal(file) && COURSE_READS_FROM.includes(file.status)

/**
 * A claimed file that never reached the queue goes to "failed" with a plain reason, and loses the passages of an
 * earlier reading (a ready Loom pasted again has some): a failed file is not searchable. Each step has its own catch:
 * one failing must not stop the other, nor the rest of the files being sent. A file left "processing" here is never
 * started, so the reaper fails it after 6 hours.
 */
export async function failClaimedFile(businessId: string, id: string, reason: string): Promise<void> {
  // Passages first: once the file is "failed", Try again could already be writing new ones.
  try {
    await clearStudyChunksForFile(createServiceRoleClient(), businessId, id)
  } catch (err) {
    console.error(`[study] could not clear passages of file ${id}`, err)
  }
  try {
    await updateStudyFile(businessId, id, { status: "failed", status_reason: reason })
  } catch (err) {
    console.error(`[study] could not mark file ${id} failed`, err)
  }
}

/** Enqueue each claimed file. One that cannot be queued goes back to "failed" with a plain reason. */
export async function sendClaimedFiles(businessId: string, ids: string[]): Promise<{ queued: number; failed: number }> {
  if (pointsAtDevClone()) {
    console.log(`[study] dev clone: ${ids.length} file(s) left in processing, run npm run study:process-local`)
    return { queued: ids.length, failed: 0 }
  }
  let failed = 0
  for (const id of ids) {
    try {
      await enqueueStudyFileTask(businessId, id)
    } catch (err) {
      failed++
      console.error(`[study] could not enqueue file ${id}`, err)
      await failClaimedFile(businessId, id, START_FAILED)
    }
  }
  return { queued: ids.length - failed, failed }
}
