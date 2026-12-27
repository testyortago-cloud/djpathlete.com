import { describe, it, expect, vi, beforeEach } from "vitest"
import { fakeBucket, fakeDb } from "./study-fakes.js"

const createMock = vi.fn()
const embedMock = vi.fn()
let bucket: ReturnType<typeof fakeBucket>

vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: () => bucket.bucket }) }))
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))
vi.mock("../ai/embeddings.js", () => ({ embedTexts: (texts: string[]) => embedMock(texts) }))

import { indexStudyFile, NO_PAGES_JSON, WRONG_PAGES_JSON } from "../study/index-file.js"
import { processStudyFile } from "../study/process-file.js"

const BIZ = "22222222-2222-2222-2222-222222222222"
const OTHER = "33333333-3333-3333-3333-333333333333"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const FILE = "00000000-0000-0000-0000-0000000000f1"
const DIR = `study/${BIZ}/${COURSE}/${FILE}`

const row = (extra: Record<string, unknown> = {}) => ({
  id: FILE,
  business_id: BIZ,
  course_id: COURSE,
  kind: "pdf",
  status: "ready",
  processing_started_at: null,
  storage_path: `${DIR}-a.pdf`,
  source_url: null,
  original_name: "a.pdf",
  mime: "application/pdf",
  ...extra,
})

const pagesJson = (texts: string[]) =>
  Buffer.from(
    JSON.stringify({
      version: 1,
      fileId: FILE,
      kind: "pdf",
      pages: texts.map((text, i) => ({ n: i + 1, text, image: `pages/${i + 1}.webp`, readBy: "text" })),
      costUsd: 0.01,
      model: null,
    }),
  )

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  bucket = fakeBucket({ [`${DIR}/pages.json`]: pagesJson(["Knee rehab after ACL surgery.", "Shoulder impingement."]) })
  embedMock.mockImplementation(async (texts: string[]) => texts.map(() => Array(384).fill(0.01)))
  createMock.mockResolvedValue({
    choices: [{ message: { content: '{"0":["knee"],"1":["shoulder"]}' }, finish_reason: "stop" }],
    usage: { cost: 0.0004 },
  })
})

describe("indexStudyFile", () => {
  it("a Loom's passages carry their start and end seconds, with no page and no picture", async () => {
    bucket = fakeBucket({
      [`${DIR}/pages.json`]: Buffer.from(
        JSON.stringify({
          version: 1,
          fileId: FILE,
          kind: "loom",
          pages: [],
          segments: [
            { start: 0, end: 50, text: "A first made-up line." },
            { start: 50, end: 200, text: "A second made-up line." },
          ],
          costUsd: 0,
          model: null,
        }),
      ),
    })
    const db = fakeDb(row({ kind: "loom", storage_path: null }))
    await indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })
    expect(db.state.chunks.map((c) => [c.start_seconds, c.end_seconds, c.page_number, c.snapshot_path])).toEqual([
      [0, 50, null, null],
      [50, 200, null, null],
    ])
  })

  it("a file of another business: throws and writes nothing, to the database or to Storage", async () => {
    const db = fakeDb(row({ business_id: OTHER }))
    await expect(indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })).rejects.toThrow(/not found/)
    expect(db.chunkWrites()).toHaveLength(0)
    expect(db.writes()).toHaveLength(0)
    expect(bucket.log).toHaveLength(0)
    expect(embedMock).not.toHaveBeenCalled()
    // The row was looked up by business, not loaded and compared afterwards only.
    expect(db.calls[0].filters).toContainEqual(["eq", "business_id", BIZ])
  })

  it("inserts rows whose business, course and file come from the row, with position, page and tags", async () => {
    const db = fakeDb(row())
    const out = await indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })
    expect(out.passages).toBe(2)
    expect(db.state.chunks).toHaveLength(2)
    expect(db.state.chunks[0]).toMatchObject({
      business_id: BIZ,
      course_id: COURSE,
      file_id: FILE,
      position: 0,
      page_number: 1,
      text: "Knee rehab after ACL surgery.",
      snapshot_path: `${DIR}/pages/1.webp`,
      body_areas: ["knee"],
    })
    expect(db.state.chunks[1]).toMatchObject({ position: 1, page_number: 2, body_areas: ["shoulder"] })
    expect(db.state.chunks[0]).toMatchObject({ start_seconds: null, end_seconds: null })
    expect(JSON.parse(db.state.chunks[0].embedding as string)).toHaveLength(384)
    // The delete is scoped to this business AND this file.
    const del = db.chunkWrites().find((c) => c.op === "delete")!
    expect(del.filters).toEqual(
      expect.arrayContaining([
        ["eq", "business_id", BIZ],
        ["eq", "file_id", FILE],
      ]),
    )
  })

  describe("the coach's own body areas", () => {
    const CALF = { business_id: BIZ, code: "own-0a1b2c3d", label: "Calf and shin" }
    const THEIRS = { business_id: OTHER, code: "own-ffffffff", label: "Theirs" }
    /** The fixed tags as above; the question about his own answers with letters. */
    const both = (own: () => unknown) =>
      createMock.mockImplementation(async (body: { messages: { content: string }[] }) =>
        body.messages[0].content.includes("I: ")
          ? own()
          : {
              choices: [{ message: { content: '{"0":["knee"],"1":["shoulder"]}' }, finish_reason: "stop" }],
              usage: { cost: 0.0004 },
            },
      )

    it("go beside the fixed ones on the passages about them, for this business only", async () => {
      both(() => ({
        choices: [{ message: { content: '{"1":{"about":"x","fits":["A","I"]},"2":{"about":"x","fits":["F"]}}' } }],
        usage: { cost: 0.001 },
      }))
      const db = fakeDb(row())
      db.state.areas.push(THEIRS, CALF)
      const out = await indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })
      expect(db.state.chunks.map((c) => c.body_areas)).toEqual([["knee", CALF.code], ["shoulder"]])
      expect(JSON.stringify(createMock.mock.calls)).toContain("I: Calf and shin")
      expect(JSON.stringify(createMock.mock.calls)).not.toContain("Theirs")
      expect(out.costUsd).toBeGreaterThan(0.0014)
    })

    it("cost nothing when he has none", async () => {
      const db = fakeDb(row())
      db.state.areas.push(THEIRS)
      await indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })
      expect(createMock).toHaveBeenCalledTimes(1)
    })

    it("never leave a file without them: when they can't be asked about, no passage is saved", async () => {
      both(() => {
        throw Object.assign(new Error("down"), { status: 402 })
      })
      const db = fakeDb(row())
      db.state.areas.push(CALF)
      await expect(indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })).rejects.toMatchObject({ status: 402 })
      expect(db.chunkWrites()).toEqual([])
    })
  })

  it("a re-index replaces the old passages instead of adding to them", async () => {
    const db = fakeDb(row())
    db.state.chunks.push({ business_id: BIZ, file_id: FILE, position: 0, text: "old" })
    db.state.chunks.push({ business_id: OTHER, file_id: "another-file", position: 0, text: "someone else" })
    await indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })
    await indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })
    const mine = db.state.chunks.filter((c) => c.file_id === FILE)
    expect(mine.map((c) => c.position)).toEqual([0, 1])
    expect(mine.some((c) => c.text === "old")).toBe(false)
    expect(db.state.chunks.some((c) => c.text === "someone else")).toBe(true)
  })

  it("records the index cost in pages.json as indexCostUsd, keeping the reading cost", async () => {
    const db = fakeDb(row())
    const out = await indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })
    const saved = bucket.json(`${DIR}/pages.json`)
    expect(saved.costUsd).toBe(0.01)
    expect(saved.indexCostUsd).toBe(out.costUsd)
    expect(out.costUsd).toBeGreaterThanOrEqual(0.0004)
    expect(out.costUsd).toBeLessThan(0.001)
  })

  it("a pages.json that names another file is refused with a plain StudyReadError, and nothing is written", async () => {
    const doc = JSON.parse(pagesJson(["Knee rehab."]).toString("utf8"))
    bucket = fakeBucket({
      [`${DIR}/pages.json`]: Buffer.from(JSON.stringify({ ...doc, fileId: "someone-elses-file" })),
    })
    const db = fakeDb(row())
    db.state.chunks.push({ business_id: BIZ, file_id: FILE, position: 0, text: "old" })
    await expect(indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })).rejects.toMatchObject({
      name: "StudyReadError",
      message: WRONG_PAGES_JSON,
    })
    expect(db.chunkWrites()).toHaveLength(0)
    expect(db.state.chunks).toHaveLength(1)
    expect(bucket.log).toHaveLength(0)
    expect(embedMock).not.toHaveBeenCalled()
  })

  it("a missing pages.json is a plain StudyReadError", async () => {
    bucket = fakeBucket({})
    const db = fakeDb(row())
    await expect(indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })).rejects.toMatchObject({
      name: "StudyReadError",
      message: NO_PAGES_JSON,
    })
  })
})

describe("processStudyFile with indexing", () => {
  const processing = () => fakeDb(row({ status: "processing" }))

  it("indexes a ready file before marking it ready", async () => {
    const db = processing()
    expect(
      await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: async () => ({ words: 200 }) }),
    ).toBe("ready")
    expect(db.state.chunks).toHaveLength(2)
  })

  it("an embedding failure ends the file in failed with the generic reason, and no passages", async () => {
    embedMock.mockRejectedValue(new Error("OpenRouter embeddings failed (500): boom"))
    const db = processing()
    expect(
      await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: async () => ({ words: 200 }) }),
    ).toBe("failed")
    expect(db.state.row).toMatchObject({
      status: "failed",
      status_reason: "Something went wrong reading this file. Press Try again.",
    })
    expect(db.state.chunks).toHaveLength(0)
  })

  it("an empty AI balance while embedding maps to the top-up text", async () => {
    embedMock.mockRejectedValue(Object.assign(new Error("402"), { status: 402 }))
    const db = processing()
    await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: async () => ({ words: 200 }) })
    expect(db.state.row).toMatchObject({
      status: "failed",
      status_reason: "The AI balance is empty. Top it up, then press Try again.",
    })
  })

  it("a tagging failure ends the file failed and removes the earlier reading's passages", async () => {
    createMock.mockRejectedValue(new Error("socket hang up"))
    const db = processing()
    db.state.chunks.push({ business_id: BIZ, file_id: FILE, position: 0, text: "from last time" })
    await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: async () => ({ words: 200 }) })
    expect(db.state.row).toMatchObject({ status: "failed" })
    expect(db.state.chunks).toHaveLength(0)
  })

  it("an empty balance sent inside a 200 while tagging ends the file failed with the top-up text", async () => {
    createMock.mockResolvedValue({ error: { code: 402, message: "Insufficient credits" } })
    const db = processing()
    await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: async () => ({ words: 200 }) })
    expect(db.state.row).toMatchObject({
      status: "failed",
      status_reason: "The AI balance is empty. Top it up, then press Try again.",
    })
    expect(db.state.chunks).toHaveLength(0)
  })

  it("an embedding failure removes the earlier reading's passages", async () => {
    embedMock.mockRejectedValue(new Error("OpenRouter embeddings failed (500): boom"))
    const db = processing()
    db.state.chunks.push({ business_id: BIZ, file_id: FILE, position: 0, text: "from last time" })
    await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: async () => ({ words: 200 }) })
    expect(db.state.row).toMatchObject({ status: "failed" })
    expect(db.state.chunks).toHaveLength(0)
  })

  it("a pages.json write failing after the insert ends the file failed with no passages", async () => {
    const file = bucket.bucket.file
    bucket.bucket.file = (path: string) => ({
      ...file(path),
      save: async () => {
        throw new Error("storage unavailable")
      },
    })
    const db = processing()
    db.state.chunks.push({ business_id: BIZ, file_id: FILE, position: 0, text: "from last time" })
    await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: async () => ({ words: 200 }) })
    // The new passages were inserted before the save threw; they must not survive it.
    expect(db.chunkWrites().some((c) => c.op === "insert")).toBe(true)
    expect(db.state.row).toMatchObject({
      status: "failed",
      status_reason: "Something went wrong reading this file. Press Try again.",
    })
    expect(db.state.chunks).toHaveLength(0)
  })

  // A run that outlived its claim (Try again, or the reaper) while a newer run read the file and marked it ready.
  const newerRunFinished = (db: ReturnType<typeof fakeDb>) => {
    Object.assign(db.state.row!, { status: "ready", processing_started_at: "2026-12-22T09:00:00.000Z" })
    db.state.chunks.push({ business_id: BIZ, file_id: FILE, position: 0, text: "the newer run's passage" })
  }

  it("a run that was reset while reading leaves the newer run's passages alone, and records nothing", async () => {
    const db = processing()
    const reader = async () => (newerRunFinished(db), { words: 200 })
    expect(await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: reader })).toBe("skipped")
    expect(db.state.chunks.map((c) => c.text)).toEqual(["the newer run's passage"])
    expect(db.state.row).toMatchObject({ status: "ready", processing_started_at: "2026-12-22T09:00:00.000Z" })
  })

  it("a reset run whose tagging then fails does not clear the newer run's passages either", async () => {
    createMock.mockRejectedValue(new Error("socket hang up"))
    const db = processing()
    const reader = async () => (newerRunFinished(db), { words: 200 })
    expect(await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: reader })).toBe("skipped")
    expect(db.state.chunks.map((c) => c.text)).toEqual(["the newer run's passage"])
  })

  it("a reset run that found too few words does not clear the newer run's passages", async () => {
    const db = processing()
    const reader = async () => (newerRunFinished(db), { words: 3 })
    expect(await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: reader })).toBe("skipped")
    expect(db.state.chunks.map((c) => c.text)).toEqual(["the newer run's passage"])
  })

  it("the re-index script, with no run, still replaces the passages", async () => {
    const db = fakeDb(row())
    db.state.chunks.push({ business_id: BIZ, file_id: FILE, position: 0, text: "old" })
    await indexStudyFile(db.client, { businessId: BIZ, fileId: FILE })
    expect(db.state.chunks.map((c) => c.text)).toEqual(["Knee rehab after ACL surgery.", "Shoulder impingement."])
  })

  it("an unreadable file gets no passages, and loses those of an earlier reading", async () => {
    const db = processing()
    db.state.chunks.push({ business_id: BIZ, file_id: FILE, position: 0, text: "from last time" })
    expect(
      await processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, { pdf: async () => ({ words: 3 }) }),
    ).toBe("unreadable")
    expect(db.state.chunks).toHaveLength(0)
    expect(embedMock).not.toHaveBeenCalled()
  })
})
