import { describe, it, expect, vi, beforeEach } from "vitest"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fakeBucket, fakeDb } from "./study-fakes.js"

let bucket: ReturnType<typeof fakeBucket>
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: () => bucket.bucket }) }))
const framesMock = vi.fn()
vi.mock("../study/video-source.js", async (original) => ({
  ...(await original<typeof import("../study/video-source.js")>()),
  withStudyVideo: async (_path: string, use: (url: string) => unknown) => use("http://local/video"),
  extractFrames: (...a: unknown[]) => framesMock(...a),
}))
const processMock = vi.fn()
vi.mock("../study/process-file.js", () => ({ processStudyFile: (...a: unknown[]) => processMock(...a) }))
const enqueueMock = vi.fn()
const queueMock = vi.fn(() => ({ enqueue: enqueueMock }))
vi.mock("firebase-admin/functions", () => ({ getFunctions: () => ({ taskQueue: queueMock }) }))

import { enqueueFramesStage, readStudyFileAndStartFrames, runFramesStage } from "../study/video-frames.js"

const BIZ = "22222222-2222-2222-2222-222222222222"
const OTHER = "33333333-3333-3333-3333-333333333333"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const FILE = "00000000-0000-0000-0000-0000000000f1"
const DIR = `study/${BIZ}/${COURSE}/${FILE}`
const TOKEN = "2026-12-18T10:00:00.000Z"
const NEWER = "2026-12-18T11:00:00.000Z"
const TASK = { businessId: BIZ, fileId: FILE, readToken: TOKEN }
const NO_PICTURES = "No pictures could be taken from this video."

const row = (extra: Record<string, unknown> = {}) => ({
  id: FILE,
  business_id: BIZ,
  course_id: COURSE,
  kind: "video",
  status: "ready",
  processing_started_at: TOKEN,
  storage_path: `${DIR}-talk.mp4`,
  ...extra,
})
const PAGES = {
  version: 1,
  fileId: FILE,
  kind: "video",
  pages: [],
  segments: [{ start: 0, end: 9, text: "Made up" }],
  costUsd: 0.01,
  model: "m",
}
const passage = (start: number, extra: Record<string, unknown> = {}) => ({
  business_id: BIZ,
  file_id: FILE,
  start_seconds: start,
  snapshot_path: `${DIR}/frames/${Math.floor(start / 15) * 15}.webp`,
  ...extra,
})

/** Pretends ffmpeg wrote `n` pictures, then runs `meanwhile`. */
const pictures = (n: number, meanwhile: () => void = () => {}) =>
  framesMock.mockImplementation(async (_url: string, dir: string) => {
    const out = Array.from({ length: n }, (_, i) => join(dir, `${i}.webp`))
    await Promise.all(out.map((p, i) => writeFile(p, `picture ${i}`)))
    meanwhile()
    return out
  })

let db: ReturnType<typeof fakeDb>
const framePaths = () => bucket.paths().filter((p) => p.includes("/frames/"))

beforeEach(() => {
  vi.clearAllMocks()
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
  bucket = fakeBucket({ [`${DIR}/pages.json`]: Buffer.from(JSON.stringify(PAGES)) })
  db = fakeDb(row())
  db.state.chunks.push(passage(0), passage(80), passage(0, { business_id: OTHER }), passage(0, { file_id: "other" }))
})

describe("taking a video's pictures", () => {
  it("saves one every 15 seconds by its second, says so in pages.json, and leaves the file's row alone", async () => {
    pictures(3)
    expect(await runFramesStage(db.client, TASK)).toBe("saved")
    expect(framePaths()).toEqual([`${DIR}/frames/0.webp`, `${DIR}/frames/15.webp`, `${DIR}/frames/30.webp`])
    expect(bucket.saves.get(`${DIR}/frames/30.webp`)!.data.toString()).toBe("picture 2")
    expect(bucket.json(`${DIR}/pages.json`)).toEqual({ ...PAGES, frames: { count: 3, everySeconds: 15 } })
    expect(db.calls.filter((c) => c.table === "study_files" && c.op !== "select")).toEqual([])
  })

  it("a passage after the last picture shows the last picture there is", async () => {
    pictures(3)
    await runFramesStage(db.client, TASK)
    expect(db.state.chunks[0].snapshot_path).toBe(`${DIR}/frames/0.webp`)
    expect(db.state.chunks[1].snapshot_path).toBe(`${DIR}/frames/30.webp`) // was 75.webp
  })

  it.each([
    ["ffmpeg fails", () => framesMock.mockRejectedValue(new Error("ffmpeg exit 1"))],
    ["ffmpeg writes nothing", () => pictures(0)],
  ])("%s: the file stays ready, says why, and only its own passages lose their picture", async (_name, arrange) => {
    arrange()
    expect(await runFramesStage(db.client, TASK)).toBe("failed")
    expect(db.state.row).toEqual(row())
    const doc = bucket.json(`${DIR}/pages.json`)
    expect(doc).toEqual({ ...PAGES, framesError: NO_PICTURES })
    expect(db.state.chunks.map((c) => c.snapshot_path)).toEqual([
      null,
      null,
      `${DIR}/frames/0.webp`, // another business
      `${DIR}/frames/0.webp`, // another file
    ])
  })

  it("a Storage read that fails once while checking for pictures still takes them, never 'No pictures'", async () => {
    pictures(3)
    const file = bucket.bucket.file
    let failed = false
    bucket.bucket.file = (path: string, at?: { generation?: number }) => {
      const f = file(path, at)
      return {
        ...f,
        download: async (...a: Parameters<typeof f.download>) => {
          if (!failed) throw ((failed = true), Object.assign(new Error("503 backend error"), { code: 503 }))
          return f.download(...a)
        },
      }
    }
    expect(await runFramesStage(db.client, TASK)).toBe("saved")
    expect(framePaths()).toHaveLength(3)
    expect(bucket.json(`${DIR}/pages.json`).framesError).toBeUndefined()
  })

  it("a second copy of the same task leaves the first one's pictures alone", async () => {
    pictures(3)
    await runFramesStage(db.client, TASK)
    const before = { paths: bucket.paths(), passages: structuredClone(db.state.chunks) }
    framesMock.mockReset().mockRejectedValue(new Error("ffmpeg exit 1"))
    expect(await runFramesStage(db.client, TASK)).toBe("skipped")
    expect(framesMock).not.toHaveBeenCalled()
    expect({ paths: bucket.paths(), passages: db.state.chunks }).toEqual(before)
  })

  it("a second copy that fails after the first one finished does not undo it", async () => {
    framesMock.mockImplementationOnce(async () => {
      pictures(3)
      await runFramesStage(db.client, TASK) // the other copy finishes meanwhile
      throw new Error("ffmpeg exit 1")
    })
    expect(await runFramesStage(db.client, TASK)).toBe("skipped")
    expect(framePaths()).toHaveLength(3)
    expect(bucket.json(`${DIR}/pages.json`).framesError).toBeUndefined()
    expect(db.state.chunks[0].snapshot_path).toBe(`${DIR}/frames/0.webp`)
  })

  it("a run for an older reading does nothing", async () => {
    db.state.row = row({ processing_started_at: NEWER })
    expect(await runFramesStage(db.client, TASK)).toBe("skipped")
    expect(framesMock).not.toHaveBeenCalled()
    expect(bucket.log).toEqual([])
  })

  it("a file of another business is skipped", async () => {
    expect(await runFramesStage(db.client, { ...TASK, businessId: OTHER })).toBe("skipped")
    expect(framesMock).not.toHaveBeenCalled()
  })

  it("read again while ffmpeg ran: writes nothing, even when ffmpeg failed", async () => {
    const reread = () => Object.assign(db.state.row!, { status: "processing", processing_started_at: null })
    pictures(3, reread)
    expect(await runFramesStage(db.client, TASK)).toBe("skipped")
    db.state.row = row()
    framesMock.mockImplementation(async () => {
      reread()
      throw new Error("ffmpeg exit 1")
    })
    expect(await runFramesStage(db.client, TASK)).toBe("skipped")
    expect(bucket.log).toEqual([])
    expect(db.state.chunks[0].snapshot_path).not.toBeNull()
  })

  it("deleted while the pictures were being sent: none are left, and pages.json is not made again", async () => {
    pictures(50) // two batches
    const file = bucket.bucket.file
    bucket.bucket.file = ((path: string, at?: { generation?: number }) => {
      const f = file(path, at)
      return {
        ...f,
        save: async (...a: Parameters<typeof f.save>) => {
          if (path.endsWith("/600.webp")) {
            // The delete route: the row first, then everything in the folder. This picture lands after it.
            db.state.row = null
            await bucket.bucket.deleteFiles({ prefix: `${DIR}/` })
          }
          return f.save(...a)
        },
      }
    }) as typeof file
    expect(await runFramesStage(db.client, TASK)).toBe("skipped")
    expect(bucket.paths()).toEqual([])
  })

  it("pages.json replaced by a newer reading at the last moment is not written over", async () => {
    pictures(1)
    const file = bucket.bucket.file
    bucket.bucket.file = ((path: string, at?: { generation?: number }) => {
      const f = file(path, at)
      return {
        ...f,
        download: async () => {
          const out = await f.download()
          if (path.endsWith("pages.json")) await file(path).save(JSON.stringify({ ...PAGES, costUsd: 9 }))
          return out
        },
      }
    }) as typeof file
    expect(await runFramesStage(db.client, TASK)).toBe("skipped")
    expect(bucket.json(`${DIR}/pages.json`)).toEqual({ ...PAGES, costUsd: 9 })
  })
})

describe("starting the pictures after the transcript", () => {
  const ids = { businessId: BIZ, fileId: FILE }

  it("a video that ended ready starts them, for that reading", async () => {
    processMock.mockResolvedValue("ready")
    const start = vi.fn()
    expect(await readStudyFileAndStartFrames(db.client, ids, start)).toBe("ready")
    expect(start).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledWith(TASK)
  })

  it.each(["failed", "unreadable", "skipped"])("a video that ended %s does not", async (outcome) => {
    processMock.mockResolvedValue(outcome)
    const start = vi.fn()
    expect(await readStudyFileAndStartFrames(db.client, ids, start)).toBe(outcome)
    expect(start).not.toHaveBeenCalled()
  })

  it("a PDF does not", async () => {
    db.state.row = row({ kind: "pdf" })
    processMock.mockResolvedValue("ready")
    const start = vi.fn()
    await readStudyFileAndStartFrames(db.client, ids, start)
    expect(start).not.toHaveBeenCalled()
  })

  it("if they cannot be started, the file stays ready and says it has no pictures", async () => {
    processMock.mockResolvedValue("ready")
    const start = vi.fn().mockRejectedValue(new Error("queue down"))
    expect(await readStudyFileAndStartFrames(db.client, ids, start)).toBe("ready")
    expect(bucket.json(`${DIR}/pages.json`).framesError).toBe(NO_PICTURES)
    expect(db.state.chunks[0].snapshot_path).toBeNull()
  })

  it("deployed, they are a second task on the same queue with the full 30 minutes", async () => {
    await enqueueFramesStage(TASK)
    expect(queueMock).toHaveBeenCalledWith("studyProcessFileTask")
    expect(enqueueMock).toHaveBeenCalledWith({ ...TASK, stage: "frames" }, { dispatchDeadlineSeconds: 1800 })
  })
})
