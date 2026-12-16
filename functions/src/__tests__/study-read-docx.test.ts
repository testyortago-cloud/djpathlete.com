import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { fakeBucket, fakeDb } from "./study-fakes.js"
import { StudyReadError } from "../study/failure-reason.js"

let bucket: ReturnType<typeof fakeBucket>
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: () => bucket.bucket }) }))

import { readDocument } from "../study/read-docx.js"

const BIZ = "22222222-2222-2222-2222-222222222222"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const FILE = "00000000-0000-0000-0000-0000000000f1"
const DIR = `study/${BIZ}/${COURSE}/${FILE}`
/** Built with jszip: a paragraph, h1, paragraph, h2, paragraph, h4, paragraph. */
const HEADINGS_DOCX = readFileSync(new URL("./fixtures/study/headings.docx", import.meta.url))

const row = (name: string) => ({
  id: FILE,
  business_id: BIZ,
  course_id: COURSE,
  kind: "document" as const,
  status: "processing",
  processing_started_at: null,
  storage_path: `${DIR}-${name}`,
  source_url: null,
  original_name: name,
  mime: null,
})

const read = (name: string, bytes: Buffer) => {
  bucket = fakeBucket({ [`${DIR}-${name}`]: bytes })
  return readDocument({ supabase: fakeDb(row(name)).client, file: row(name) })
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("readDocument", () => {
  it("splits a .docx into sections at h1 to h3, and writes no pages", async () => {
    const out = await read("shoulder.docx", HEADINGS_DOCX)
    const doc = bucket.json(`${DIR}/pages.json`)
    expect(doc).toEqual({
      version: 1,
      fileId: FILE,
      kind: "document",
      pages: [],
      sections: [
        { heading: "", text: "Intro text before any heading." },
        { heading: "Shoulder anatomy", text: "The serratus anterior holds the scapula to the rib cage." },
        {
          heading: "Scapular rotation",
          text: "Upward rotation happens when the arm is raised.\nA small heading\nThis stays in the rotation section.",
        },
      ],
      costUsd: 0,
      model: null,
    })
    expect(out).toEqual({ words: 5 + 2 + 10 + 2 + 8 + 3 + 6, pageCount: null })
    expect(bucket.log[0]).toEqual({ op: "deleteFiles", path: `${DIR}/pages/` })
  })

  it("an old Word file (.doc) gets the exact message", async () => {
    await expect(read("old.doc", Buffer.from("\xd0\xcf\x11\xe0 legacy"))).rejects.toEqual(
      new StudyReadError("Old Word files (.doc) can't be read. Save it as .docx or PDF and upload it."),
    )
  })

  it("a damaged .docx gets the exact message", async () => {
    await expect(read("broken.docx", Buffer.from("not a zip"))).rejects.toEqual(
      new StudyReadError("This file is damaged. Save it again and upload it."),
    )
  })

  it("a .txt or .md file is one section of UTF-8 text", async () => {
    const out = await read("notes.md", Buffer.from("# Cues\n\nRibs down — brace, then breathe.\n", "utf8"))
    expect(bucket.json(`${DIR}/pages.json`).sections).toEqual([
      { heading: "", text: "# Cues\n\nRibs down — brace, then breathe." },
    ])
    expect(out).toEqual({ words: 8, pageCount: null })
  })
})
