import { describe, it, expect, vi, beforeEach } from "vitest"
import { fakeBucket, fakeDb } from "./study-fakes.js"

let bucket: ReturnType<typeof fakeBucket>
// Indexing (embeddings + tags) has its own suite; a stand-in here so no AI call can be made.
const indexMock = vi.fn(async () => ({ passages: 1, costUsd: 0 }))
vi.mock("../study/index-file.js", () => ({
  indexStudyFile: (...args: unknown[]) => indexMock(...(args as [])),
  clearStudyChunks: async () => {},
}))
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: () => bucket.bucket }) }))

import { processStudyFile } from "../study/process-file.js"
import { NO_TIMES, NO_TRANSCRIPT } from "../study/read-loom.js"

const BIZ = "22222222-2222-2222-2222-222222222222"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const FILE = "00000000-0000-0000-0000-0000000000f1"
const DIR = `study/${BIZ}/${COURSE}/${FILE}`

const row = () => ({
  id: FILE,
  business_id: BIZ,
  course_id: COURSE,
  kind: "loom" as const,
  status: "processing",
  processing_started_at: null,
  storage_path: null,
  source_url: "https://www.loom.com/share/abc123",
  original_name: "https://www.loom.com/share/abc123",
  mime: null,
})

/** Made-up, neutral words: 60 of them across three timed lines. */
const GOOD = [
  "A video title",
  "Transcript",
  "0:00",
  Array.from({ length: 20 }, (_, i) => `alpha${i}`).join(" "),
  "0:12",
  Array.from({ length: 20 }, (_, i) => `beta${i}`).join(" "),
  "1:05",
  Array.from({ length: 20 }, (_, i) => `gamma${i}`).join(" "),
].join("\n")

const run = async (objects: Record<string, Buffer>) => {
  bucket = fakeBucket(objects)
  const db = fakeDb(row())
  const outcome = await processStudyFile(db.client, { businessId: BIZ, fileId: FILE })
  return { outcome, db, final: db.final().payload as Record<string, unknown> }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("reading a Loom", () => {
  it("with no transcript saved: failed, 'Paste the transcript first.'", async () => {
    const { outcome, final } = await run({})
    expect(outcome).toBe("failed")
    expect(final).toMatchObject({ status: "failed", status_reason: "Paste the transcript first." })
    expect(NO_TRANSCRIPT).toBe("Paste the transcript first.")
    expect(indexMock).not.toHaveBeenCalled()
  })

  it("with no times in the text: unreadable, with the reason", async () => {
    const words = Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ")
    const { outcome, final } = await run({ [`${DIR}/transcript.txt`]: Buffer.from(words) })
    expect(outcome).toBe("unreadable")
    expect(final).toMatchObject({
      status: "unreadable",
      status_reason: "We couldn't find any times in this text. Copy it from Loom's transcript panel, with the times.",
    })
    expect(final).not.toHaveProperty("duration_seconds")
    expect(NO_TIMES).toBe(final.status_reason)
    expect(bucket.json(`${DIR}/pages.json`).segments).toEqual([])
    expect(indexMock).not.toHaveBeenCalled()
  })

  it("under 50 words: unreadable, and what to do fits the button beside it, 'Paste again'", async () => {
    const { outcome, final } = await run({ [`${DIR}/transcript.txt`]: Buffer.from("0:00 Too short to keep.") })
    expect(outcome).toBe("unreadable")
    expect(final.status_reason).toBe(
      "We couldn't find enough words in this transcript. Copy all of it from Loom, then press Paste again.",
    )
  })

  it("a good transcript writes timed segments, costs nothing, stores the length and is indexed", async () => {
    const { outcome, final } = await run({ [`${DIR}/transcript.txt`]: Buffer.from(GOOD) })
    expect(outcome).toBe("ready")
    const doc = bucket.json(`${DIR}/pages.json`)
    expect(doc).toMatchObject({ version: 1, fileId: FILE, kind: "loom", pages: [], costUsd: 0, model: null })
    expect(doc.segments.map((s: { start: number; end: number }) => [s.start, s.end])).toEqual([
      [0, 12],
      [12, 65],
      [65, 75],
    ])
    expect(doc.segments[1].text).toMatch(/^beta0 /)
    expect(final).toMatchObject({ status: "ready", status_reason: null, page_count: null, duration_seconds: 75 })
    // With this run's token, so a run that outlived its claim cannot replace a newer run's passages.
    expect(indexMock).toHaveBeenCalledWith(expect.anything(), { businessId: BIZ, fileId: FILE }, expect.any(String))
  })
})
