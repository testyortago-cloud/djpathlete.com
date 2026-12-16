// lib/study/start-processing.ts — what the two "read" routes share: which files may be sent, and sending the
// ones already claimed (claimStudyFilesForProcessing) to the studyProcessFileTask queue.
import { enqueueStudyFileTask } from "@/lib/ai-task-queue"
import { STUDY_READABLE_FROM, updateStudyFile, type StudyFile } from "@/lib/db/study-files"

export const START_FAILED = "We couldn't start reading this file. Press Try again."

const DEV_CLONE_HOST = "anjvztjiokcgiyhobknq.supabase.co"

/**
 * The deployed task reads PRODUCTION, so a task enqueued from a dev server would look for a file that is not
 * there. On the dev clone the file is left in "processing" for scripts/study-process-local.ts instead.
 */
function pointsAtDevClone(): boolean {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname === DEV_CLONE_HOST
  } catch {
    return false
  }
}

/** Why this file cannot be sent to be read, in Darren's words; null when it can. */
export function processRefusal(file: Pick<StudyFile, "kind" | "status">): string | null {
  if (file.status === "processing") return "This file is already being read."
  // A Loom is read from the transcript Darren pastes (PUT files/[id]/transcript). One still "uploaded" has none, so
  // neither "Read files" nor Try again sends it; a failed or unreadable one has its transcript and can be re-read.
  if (file.kind === "loom" && file.status === "uploaded") return "Paste the transcript first."
  if (file.status === "uploading") return "This file isn't uploaded yet."
  if (!STUDY_READABLE_FROM.includes(file.status)) return "This file has already been read."
  return null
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
      // Its own catch: one failed reset must not stop the rest being sent. A file left "processing" here is never
      // started, so the reaper fails it with the same reason after 6 hours.
      await updateStudyFile(businessId, id, { status: "failed", status_reason: START_FAILED }).catch((e: unknown) =>
        console.error(`[study] could not mark file ${id} failed`, e),
      )
    }
  }
  return { queued: ids.length - failed, failed }
}
