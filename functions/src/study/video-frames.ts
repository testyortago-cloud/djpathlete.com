// functions/src/study/video-frames.ts — a video's second stage: a picture every 15 seconds, taken after its transcript
// is ready. It never changes the file's status. readStudyFileAndStartFrames at the bottom is what the task function
// and the dev-clone runner call to read any file: it starts this stage after a video's transcript.
import { readFile } from "node:fs/promises"
import type { SupabaseClient } from "@supabase/supabase-js"
import { FRAME_SECONDS } from "./chunk.js"
import { hasFrames, patchPagesJson, sourcePath, studyBucket, studyFileDir } from "./output.js"
import { processStudyFile, type StudyFileRow, type StudyOutcome } from "./process-file.js"
import { extractFrames, withStudyVideo, withWorkDir } from "./video-source.js"

export const NO_PICTURES = "No pictures could be taken from this video."
/** Pictures sent at once. Between batches the file is checked again. */
const BATCH = 40

/** `readToken` is the processing_started_at of the reading these pictures belong to. */
export interface FramesTask {
  businessId: string
  fileId: string
  readToken: string
}

/**
 * The file, only while it is still the reading this run was started for: ready, with the same start stamp. Reading it
 * again resets the stamp, and deleting it removes the row, so a late run finds nothing and must write nothing.
 */
async function currentReading(supabase: SupabaseClient, t: FramesTask): Promise<StudyFileRow | null> {
  const { data, error } = await supabase
    .from("study_files")
    .select("id, business_id, course_id, kind, status, storage_path, source_url, original_name, mime")
    .eq("business_id", t.businessId)
    .eq("id", t.fileId)
    .eq("kind", "video")
    .eq("status", "ready")
    .eq("processing_started_at", t.readToken)
    .maybeSingle()
  if (error) throw new Error(`[study] could not read file ${t.fileId}: ${error.message}`)
  return data as StudyFileRow | null
}

/** This run is out of date. If the file was deleted meanwhile, take back any pictures already put in its folder. */
async function standDown(supabase: SupabaseClient, t: FramesTask, dir: string): Promise<"skipped"> {
  const { data, error } = await supabase
    .from("study_files")
    .select("id")
    .eq("business_id", t.businessId)
    .eq("id", t.fileId)
    .maybeSingle()
  // Only when the row is known to be gone: a newer reading's pictures live in the same folder.
  if (!error && !data) await studyBucket().deleteFiles({ prefix: `${dir}/frames/` })
  console.log(`[study] file ${t.fileId} was read again or deleted; its pictures were not saved`)
  return "skipped"
}

/** Point this file's passages at `path`: all of them, or only those starting at or after `from`. */
async function setSnapshots(supabase: SupabaseClient, t: FramesTask, path: string | null, from = 0): Promise<void> {
  const { error } = await supabase
    .from("study_chunks")
    .update({ snapshot_path: path })
    .eq("business_id", t.businessId)
    .eq("file_id", t.fileId)
    .gte("start_seconds", from)
  if (error) throw new Error(`[study] could not update the passages of file ${t.fileId}: ${error.message}`)
}

/**
 * The file keeps its transcript and says it has no pictures. Each step has its own catch: one failing must not stop
 * the others, and none of them is worth more than the transcript.
 */
export async function recordNoPictures(supabase: SupabaseClient, t: FramesTask): Promise<"failed" | "skipped"> {
  const file = await currentReading(supabase, t)
  if (!file) return "skipped"
  const dir = studyFileDir(file)
  // A second copy of the same task: the first one's pictures are good. If that can't be read, take it as the usual case.
  if (await hasFrames(dir).catch(() => false)) return "skipped"
  const steps: [string, () => Promise<unknown>][] = [
    ["clear the picture of each passage", () => setSnapshots(supabase, t, null)],
    ["write why there are no pictures", () => patchPagesJson(dir, { framesError: NO_PICTURES, frames: undefined })],
    ["remove half the pictures", () => studyBucket().deleteFiles({ prefix: `${dir}/frames/` })],
  ]
  for (const [what, step] of steps) {
    await step().catch((err) => console.error(`[study] file ${t.fileId}: could not ${what}`, err))
  }
  return "failed"
}

export async function runFramesStage(supabase: SupabaseClient, t: FramesTask): Promise<"saved" | "failed" | "skipped"> {
  const file = await currentReading(supabase, t)
  if (!file) {
    console.log(`[study] file ${t.fileId} is not the reading these pictures are for, skipping`)
    return "skipped"
  }
  const dir = studyFileDir(file)
  try {
    // A passing Storage error is not "no pictures": take them. If they were there after all, the same names are
    // written again with the same pictures.
    if (await hasFrames(dir).catch(() => false)) {
      console.log(`[study] file ${t.fileId} already has its pictures, skipping`)
      return "skipped"
    }
    return await withWorkDir(async (work) => {
      const pictures = await withStudyVideo(sourcePath(file), (url) => extractFrames(url, work))
      if (!pictures.length) throw new Error("[study] ffmpeg wrote no pictures")

      if (!(await currentReading(supabase, t))) return standDown(supabase, t, dir)
      // Nothing is cleared first: the same video gives the same names, and a second copy of this task may be saving.
      for (let i = 0; i < pictures.length; i += BATCH) {
        await Promise.all(
          pictures.slice(i, i + BATCH).map(async (path, j) =>
            studyBucket()
              .file(`${dir}/frames/${(i + j) * FRAME_SECONDS}.webp`)
              .save(await readFile(path), { contentType: "image/webp", resumable: false }),
          ),
        )
        if (!(await currentReading(supabase, t))) return standDown(supabase, t, dir)
      }

      const count = pictures.length
      // A video's last key frame can be well before its end: passages after it show the last picture there is.
      const last = `${dir}/frames/${(count - 1) * FRAME_SECONDS}.webp`
      await setSnapshots(supabase, t, last, count * FRAME_SECONDS)
      // Last of all: `frames` in pages.json means this stage is finished, and a second copy of the task stops there.
      const saved = await patchPagesJson(dir, {
        frames: { count, everySeconds: FRAME_SECONDS },
        framesError: undefined,
      })
      if (!saved) return standDown(supabase, t, dir)
      return "saved"
    })
  } catch (err) {
    console.error(`[study] taking pictures from file ${t.fileId} failed`, err)
    return recordNoPictures(supabase, t)
  }
}

/** Deployed: the pictures are a second task on the same queue, with 30 minutes of their own. */
export async function enqueueFramesStage(t: FramesTask): Promise<void> {
  const { getFunctions } = await import("firebase-admin/functions")
  const { DISPATCH_DEADLINE_SECONDS } = await import("../lib/generation-budget.js")
  await getFunctions()
    .taskQueue("studyProcessFileTask")
    .enqueue({ ...t, stage: "frames" }, { dispatchDeadlineSeconds: DISPATCH_DEADLINE_SECONDS })
}

/**
 * Read one file, then start its pictures if it is a video that ended ready. `startFrames` is how: the queue when
 * deployed, straight away in scripts/study-process-local.ts (there is no queue on the dev clone).
 */
export async function readStudyFileAndStartFrames(
  supabase: SupabaseClient,
  { businessId, fileId }: { businessId: string; fileId: string },
  startFrames: (t: FramesTask) => Promise<unknown>,
): Promise<StudyOutcome> {
  const outcome = await processStudyFile(supabase, { businessId, fileId })
  if (outcome !== "ready") return outcome
  const { data, error } = await supabase
    .from("study_files")
    .select("processing_started_at")
    .eq("business_id", businessId)
    .eq("id", fileId)
    .eq("kind", "video")
    .eq("status", "ready")
    .maybeSingle()
  if (error) throw new Error(`[study] could not start the pictures of file ${fileId}: ${error.message}`)
  const readToken = (data as { processing_started_at: string | null } | null)?.processing_started_at
  if (!readToken) return outcome // not a video, or read again already
  const task = { businessId, fileId, readToken }
  try {
    await startFrames(task)
  } catch (err) {
    console.error(`[study] could not start the pictures of file ${fileId}`, err)
    await recordNoPictures(supabase, task)
  }
  return outcome
}
