// lib/study/start-generating.ts — sends a claimed write-up (claimStudyOutput) to the studyGenerateTask queue.
import { enqueueStudyGenerateTask } from "@/lib/ai-task-queue"
import { failStudyOutput } from "@/lib/db/study-outputs"
import { pointsAtDevClone } from "@/lib/study/start-processing"

export const GENERATE_START_FAILED = "We couldn't start writing this. Press Try again."

/** Null when it was sent; otherwise the plain reason, already saved on the row. */
export async function sendStudyOutput(
  businessId: string,
  run: { id: string; runToken: string },
): Promise<string | null> {
  if (pointsAtDevClone()) {
    console.log(`[study] dev clone: write-up ${run.id} left queued, run npm run study:generate-local`)
    return null
  }
  try {
    await enqueueStudyGenerateTask(businessId, run.id, run.runToken)
    return null
  } catch (err) {
    console.error(`[study] could not enqueue write-up ${run.id}`, err)
    // If this fails too, the row stays queued and the reaper fails it after 40 minutes.
    await failStudyOutput(businessId, run.id, run.runToken, GENERATE_START_FAILED).catch((e) =>
      console.error(`[study] could not mark write-up ${run.id} failed`, e),
    )
    return GENERATE_START_FAILED
  }
}
