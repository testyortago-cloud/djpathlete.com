import { describe, it, expect, vi, beforeEach } from "vitest"
import sharp from "sharp"
import * as mupdf from "mupdf"
import { fakeBucket, fakeDb } from "./study-fakes.js"
import { StudyReadError } from "../study/failure-reason.js"

const visionMock = vi.fn()
let bucket: ReturnType<typeof fakeBucket>

// Indexing (embeddings + tags) has its own suite; a stand-in here so no AI call can be made.
vi.mock("../study/index-file.js", () => ({
  indexStudyFile: async () => ({ passages: 1, costUsd: 0 }),
  clearStudyChunks: async () => {},
}))
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: () => bucket.bucket }) }))
vi.mock("../study/read-image.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../study/read-image.js")>()),
  readPictureWithVision: (...a: unknown[]) => visionMock(...a),
}))

import { readPdf } from "../study/read-pdf.js"
import { processStudyFile } from "../study/process-file.js"

const BIZ = "22222222-2222-2222-2222-222222222222"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const FILE = "00000000-0000-0000-0000-0000000000f1"
const SRC = `study/${BIZ}/${COURSE}/${FILE}-notes.pdf`
const DIR = `study/${BIZ}/${COURSE}/${FILE}`
const DAMAGED = "This file is damaged or locked. Save it again as a normal PDF and upload it."

const row = () => ({
  id: FILE,
  business_id: BIZ,
  course_id: COURSE,
  kind: "pdf" as const,
  status: "processing",
  processing_started_at: null,
  storage_path: SRC,
  source_url: null,
  original_name: "notes.pdf",
  mime: "application/pdf",
})

/** A PDF with one page per entry: a string becomes a line of text, null a blank page (a "scanned" page). */
function makePdf(pages: (string | null)[], save = "compress"): Buffer {
  const doc = new mupdf.PDFDocument()
  const font = doc.addSimpleFont(new mupdf.Font("Helvetica"))
  for (const text of pages) {
    const res = doc.addObject({ Font: { F1: font } })
    const content = text === null ? "" : `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res, content))
  }
  return Buffer.from(doc.saveToBuffer(save).asUint8Array())
}

const read = () => readPdf({ supabase: fakeDb(row()).client, file: row() })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  visionMock.mockResolvedValue({ text: "", costUsd: 0, model: "anthropic/claude-haiku-5.5" })
})

describe("readPdf", () => {
  it("reads a 2-page text PDF: text per page, a 1280-wide WebP per page, page count 2, no vision call", async () => {
    bucket = fakeBucket({
      [SRC]: makePdf(["The serratus anterior holds the scapula", "Upward rotation of the scapula"]),
    })
    const out = await read()
    expect(out).toEqual({ words: 11, pageCount: 2 })
    expect(visionMock).not.toHaveBeenCalled()

    expect(bucket.log[0]).toEqual({ op: "deleteFiles", path: `${DIR}/pages/` })
    const webps = bucket.log.filter((l) => l.op === "save" && l.path.endsWith(".webp"))
    expect(webps.map((l) => [l.path, l.contentType])).toEqual([
      [`${DIR}/pages/1.webp`, "image/webp"],
      [`${DIR}/pages/2.webp`, "image/webp"],
    ])
    const meta = await sharp(bucket.saves.get(`${DIR}/pages/1.webp`)!.data).metadata()
    expect([meta.format, meta.width]).toEqual(["webp", 1280])

    expect(bucket.json(`${DIR}/pages.json`)).toEqual({
      version: 1,
      fileId: FILE,
      kind: "pdf",
      pages: [
        { n: 1, text: "The serratus anterior holds the scapula", image: "pages/1.webp", readBy: "text" },
        { n: 2, text: "Upward rotation of the scapula", image: "pages/2.webp", readBy: "text" },
      ],
      costUsd: 0,
      model: null,
    })
  })

  it("a page with no text is read from its picture once, marked vision, and its cost counted", async () => {
    bucket = fakeBucket({ [SRC]: makePdf(["The serratus anterior holds the scapula", null]) })
    visionMock.mockResolvedValue({
      text: "A diagram of the shoulder blade",
      costUsd: 0.001,
      model: "anthropic/claude-haiku-5.5",
    })
    const out = await read()
    expect(visionMock).toHaveBeenCalledTimes(1)
    const [png, mime] = visionMock.mock.calls[0]
    expect(mime).toBe("image/png")
    expect((await sharp(png as Buffer).metadata()).format).toBe("png")
    const doc = bucket.json(`${DIR}/pages.json`)
    expect(doc.pages[1]).toEqual({
      n: 2,
      text: "A diagram of the shoulder blade",
      image: "pages/2.webp",
      readBy: "vision",
    })
    expect(doc.costUsd).toBe(0.001)
    expect(doc.model).toBe("anthropic/claude-haiku-5.5")
    expect(out.words).toBe(6 + 6)
  })

  it("a PDF longer than one batch of 25 keeps every page, in order", async () => {
    const texts = Array.from({ length: 27 }, (_, i) => `This is page number ${i + 1} of the deck`)
    bucket = fakeBucket({ [SRC]: makePdf(texts) })
    const out = await read()
    expect(out.pageCount).toBe(27)
    const doc = bucket.json(`${DIR}/pages.json`)
    expect(doc.pages.map((p: { n: number; text: string }) => [p.n, p.text])).toEqual(texts.map((t, i) => [i + 1, t]))
    expect(bucket.saves.has(`${DIR}/pages/27.webp`)).toBe(true)
  })

  it("a failure mid-batch waits for that batch's uploads to settle, even a failing one, before it is rethrown", async () => {
    bucket = fakeBucket({ [SRC]: makePdf(["The serratus anterior holds the scapula", null]) })
    const realFile = bucket.bucket.file
    let uploadSettled = false
    bucket.bucket.file = (path: string) => {
      const f = realFile(path)
      if (!path.endsWith("/pages/1.webp")) return f
      return {
        ...f,
        save: () =>
          new Promise<void>((_, reject) =>
            setTimeout(() => {
              uploadSettled = true
              reject(new Error("upload failed"))
            }, 30),
          ),
      }
    }
    const balance = Object.assign(new Error("402 Insufficient credits"), { status: 402 })
    visionMock.mockRejectedValue(balance)
    const err = await read().catch((e: unknown) => e)
    // The read's own error wins (the core maps it to the balance message), and no upload is left in flight.
    expect(err).toBe(balance)
    expect(uploadSettled).toBe(true)
  })

  it("garbage bytes are a damaged file", async () => {
    bucket = fakeBucket({ [SRC]: Buffer.from("this is not a pdf at all") })
    await expect(read()).rejects.toEqual(new StudyReadError(DAMAGED))
  })

  it("a password-locked PDF is a locked file", async () => {
    bucket = fakeBucket({ [SRC]: makePdf(["secret"], "encrypt=aes-256,user-password=pw,owner-password=pw") })
    const err = await read().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(StudyReadError)
    expect((err as Error).message).toBe(DAMAGED)
  })

  it("a blank PDF ends unreadable through the core", async () => {
    bucket = fakeBucket({ [SRC]: makePdf([null, null]) })
    const db = fakeDb(row())
    expect(await processStudyFile(db.client, { businessId: BIZ, fileId: FILE })).toBe("unreadable")
    expect(db.final().payload).toMatchObject({ status: "unreadable", page_count: 2 })
    expect(visionMock).toHaveBeenCalledTimes(2)
  })
})
