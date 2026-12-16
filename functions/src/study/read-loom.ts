// functions/src/study/read-loom.ts — a Loom is read from the transcript Darren pasted (PUT .../transcript saved it as
// transcript.txt in the file's folder). No copy of the video is kept and no pictures are taken, so this is free.
import { StudyReadError } from "./failure-reason.js"
import { parseLoomTranscript } from "./loom-transcript.js"
import type { StudyReader } from "./process-file.js"
import { countWords, savePagesJson, studyBucket, studyFileDir } from "./output.js"

export const NO_TRANSCRIPT = "Paste the transcript first."
export const NO_TIMES = "We couldn't find any times in this text. Copy it from Loom's transcript panel, with the times."
/** The last line has no next line to end it. */
export const LAST_SEGMENT_SECONDS = 10

export const readLoom: StudyReader = async ({ file }) => {
  const dir = studyFileDir(file)
  let text: string
  try {
    const [bytes] = await studyBucket().file(`${dir}/transcript.txt`).download()
    text = bytes.toString("utf8")
  } catch (err) {
    if ((err as { code?: unknown }).code === 404) throw new StudyReadError(NO_TRANSCRIPT)
    throw err
  }

  const parsed = parseLoomTranscript(text)
  const segments = parsed.map((s, i) => ({
    start: s.start,
    end: parsed[i + 1]?.start ?? s.start + LAST_SEGMENT_SECONDS,
    text: s.text,
  }))
  // Written even when empty, so an earlier reading of this file never outlives a bad paste.
  await savePagesJson(dir, {
    version: 1,
    fileId: file.id,
    kind: "loom",
    pages: [],
    segments,
    costUsd: 0,
    model: null,
  })
  if (!segments.length) return { words: 0, pageCount: null, unreadableReason: NO_TIMES }
  return {
    words: segments.reduce((sum, s) => sum + countWords(s.text), 0),
    pageCount: null,
    durationSeconds: segments.at(-1)!.end,
  }
}
