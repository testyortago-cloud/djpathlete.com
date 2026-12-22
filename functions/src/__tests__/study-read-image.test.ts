import { describe, it, expect, vi, beforeEach } from "vitest"
import sharp from "sharp"
import { fakeBucket, fakeDb } from "./study-fakes.js"

const createMock = vi.fn()
let bucket: ReturnType<typeof fakeBucket>

// Indexing (embeddings + tags) has its own suite; a stand-in here so no AI call can be made.
vi.mock("../study/index-file.js", () => ({
  indexStudyFile: async () => ({ passages: 1, costUsd: 0 }),
  clearStudyChunks: async () => {},
}))
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: () => bucket.bucket }) }))
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))

import { readImage, readPictureWithVision } from "../study/read-image.js"
import { processStudyFile } from "../study/process-file.js"
import { StudyReadError } from "../study/failure-reason.js"

const BIZ = "22222222-2222-2222-2222-222222222222"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const FILE = "00000000-0000-0000-0000-0000000000f1"
const SRC = `study/${BIZ}/${COURSE}/${FILE}-whiteboard.png`
const DIR = `study/${BIZ}/${COURSE}/${FILE}`

const row = {
  id: FILE,
  business_id: BIZ,
  course_id: COURSE,
  kind: "image" as const,
  status: "processing",
  processing_started_at: null,
  storage_path: SRC,
  source_url: null,
  original_name: "whiteboard.png",
  mime: "image/png",
}

const answer = (text: string, usage: Record<string, unknown> = { prompt_tokens: 4000, completion_tokens: 200 }) => ({
  choices: [{ message: { content: text }, finish_reason: "stop" }],
  usage,
})

let png: Buffer
beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  process.env.OPENROUTER_API_KEY = "test-key"
  png = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "white" } })
    .png()
    .toBuffer()
  bucket = fakeBucket({ [SRC]: png })
})

describe("readPictureWithVision", () => {
  it("asks Haiku 5.5 with reasoning off and the picture as a data URL", async () => {
    createMock.mockResolvedValue(answer("Scapula diagram showing upward rotation."))
    const out = await readPictureWithVision(png, "image/png")
    expect(out.text).toBe("Scapula diagram showing upward rotation.")
    expect(out.model).toBe("anthropic/claude-haiku-5.5")
    const body = createMock.mock.calls[0][0]
    expect(body.model).toBe("anthropic/claude-haiku-5.5")
    expect(body.reasoning).toEqual({ enabled: false })
    const parts = body.messages.at(-1).content
    const img = parts.find((p: { type: string }) => p.type === "image_url")
    expect(img.image_url.url).toBe(`data:image/png;base64,${png.toString("base64")}`)
    expect(JSON.stringify(body.messages)).toMatch(/transcribe/i)
  })

  it("uses the cost OpenRouter reports when there is one", async () => {
    createMock.mockResolvedValue(answer("x", { prompt_tokens: 4000, completion_tokens: 200, cost: 0.0042 }))
    expect((await readPictureWithVision(png, "image/png")).costUsd).toBe(0.0042)
  })

  it("otherwise prices the tokens at $0.10 in / $0.50 out per million", async () => {
    createMock.mockResolvedValue(answer("x", { prompt_tokens: 4000, completion_tokens: 200 }))
    expect((await readPictureWithVision(png, "image/png")).costUsd).toBeCloseTo(0.0004 + 0.0001, 10)
  })

  it("turns off the client's own tries and limits each try to 2 minutes", async () => {
    createMock.mockResolvedValue(answer("x"))
    await readPictureWithVision(png, "image/png")
    expect(createMock.mock.calls[0][1]).toMatchObject({ maxRetries: 0, timeout: 120_000 })
  })
})

describe("readPictureWithVision, a cut-off answer", () => {
  const cut = (text: string, cost: number) => ({
    choices: [{ message: { content: text }, finish_reason: "length" }],
    usage: { cost },
  })

  it("is never kept: it asks once more with a bigger budget, and both calls are paid for", async () => {
    createMock
      .mockResolvedValueOnce(cut("The table starts with", 0.001))
      .mockResolvedValueOnce(answer("The whole table, read to the end.", { cost: 0.003 }))
    const out = await readPictureWithVision(png, "image/png")
    expect(out.text).toBe("The whole table, read to the end.")
    expect(out.costUsd).toBeCloseTo(0.004, 10)
    expect(createMock.mock.calls.map((c) => c[0].max_tokens)).toEqual([3000, 8000])
    expect(createMock.mock.calls[1][0].reasoning).toEqual({ enabled: false })
  })

  it("cut off twice fails the read with a plain message, keeping nothing", async () => {
    createMock.mockResolvedValueOnce(cut("part", 0.001)).mockResolvedValueOnce(cut("still part", 0.003))
    await expect(readPictureWithVision(png, "image/png")).rejects.toEqual(
      new StudyReadError("A page has too much on it to read from its picture. Split the file and upload the parts."),
    )
    expect(createMock).toHaveBeenCalledTimes(2)
  })
})

describe("readImage", () => {
  it("writes a 1280-wide snapshot and pages.json, clearing old pages first, and counts the words", async () => {
    createMock.mockResolvedValue(answer("The serratus anterior holds the scapula.", { cost: 0.001 }))
    const db = fakeDb({ ...row })
    const out = await readImage({ supabase: db.client, file: row })
    expect(out).toEqual({ words: 6, pageCount: 1 })

    expect(bucket.log[0]).toEqual({ op: "deleteFiles", path: `${DIR}/pages/` })
    const snap = bucket.saves.get(`${DIR}/pages/1.webp`)!
    expect(snap.contentType).toBe("image/webp")
    const meta = await sharp(snap.data).metadata()
    expect([meta.format, meta.width]).toEqual(["webp", 1280])

    expect(bucket.json(`${DIR}/pages.json`)).toEqual({
      version: 1,
      fileId: FILE,
      kind: "image",
      pages: [{ n: 1, text: "The serratus anterior holds the scapula.", image: "pages/1.webp", readBy: "vision" }],
      costUsd: 0.001,
      model: "anthropic/claude-haiku-5.5",
    })
  })

  it("a small picture is not enlarged", async () => {
    bucket = fakeBucket({
      [SRC]: await sharp({ create: { width: 300, height: 200, channels: 3, background: "red" } })
        .png()
        .toBuffer(),
    })
    createMock.mockResolvedValue(answer("a red square"))
    await readImage({ supabase: fakeDb({ ...row }).client, file: row })
    expect((await sharp(bucket.saves.get(`${DIR}/pages/1.webp`)!.data).metadata()).width).toBe(300)
  })
})

describe("image files through the core", () => {
  const run = (db: ReturnType<typeof fakeDb>) => processStudyFile(db.client, { businessId: BIZ, fileId: FILE })

  it("an empty AI balance (402) ends failed with the top-up text", async () => {
    createMock.mockRejectedValue(Object.assign(new Error("402 Insufficient credits"), { status: 402 }))
    const db = fakeDb({ ...row })
    expect(await run(db)).toBe("failed")
    expect(db.final().payload).toMatchObject({
      status: "failed",
      status_reason: "The AI balance is empty. Top it up, then press Try again.",
    })
  })

  // OpenRouter can answer 200 with the provider's failure inside. Read as "", the file would say it has no words.
  it.each([
    ["at the top", { error: { code: 402, message: "Insufficient credits" }, usage: {} }],
    [
      "in the choice",
      { choices: [{ message: { content: "" }, finish_reason: "error", error: { code: 402, message: "no credit" } }] },
    ],
  ])("a 402 sent inside a 200 (%s) ends failed with the top-up text, not 'not enough text'", async (_where, res) => {
    createMock.mockResolvedValue(res)
    const db = fakeDb({ ...row })
    expect(await run(db)).toBe("failed")
    expect(db.final().payload).toMatchObject({
      status: "failed",
      status_reason: "The AI balance is empty. Top it up, then press Try again.",
    })
  })

  it("an answer with nothing in it throws with its cost, never an empty read", async () => {
    createMock.mockResolvedValue({ usage: { cost: 0.001 } })
    await expect(readPictureWithVision(png, "image/png")).rejects.toMatchObject({
      message: expect.stringMatching(/nothing in it/),
      costUsd: 0.001,
    })
  })

  it("an answer with nothing in it ends failed with Try again, not 'not enough text'", async () => {
    createMock.mockResolvedValue({ usage: { cost: 0.001 } })
    const db = fakeDb({ ...row })
    expect(await run(db)).toBe("failed")
    expect(db.final().payload).toMatchObject({
      status: "failed",
      status_reason: "Something went wrong reading this file. Press Try again.",
    })
  })

  it("four words is unreadable, five is ready, and page_count is 1", async () => {
    createMock.mockResolvedValue(answer("just four words here"))
    const db = fakeDb({ ...row })
    expect(await run(db)).toBe("unreadable")
    createMock.mockResolvedValue(answer("now there are five words"))
    const db2 = fakeDb({ ...row })
    expect(await run(db2)).toBe("ready")
    expect(db2.final().payload).toMatchObject({ page_count: 1 })
  })
})
