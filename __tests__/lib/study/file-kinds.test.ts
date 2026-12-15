// @vitest-environment node
import { describe, it, expect } from "vitest"
import { classifyStudyFile, STUDY_MAX_UPLOAD_BYTES } from "@/lib/study/file-kinds"

const SLIDES = "Slides can't be read directly. Save it as a PDF first, then upload the PDF."
const UNSUPPORTED = "This type of file isn't supported yet."

describe("classifyStudyFile", () => {
  it.each([
    ["a.pdf", "pdf"],
    ["a.docx", "document"],
    ["a.doc", "document"],
    ["a.txt", "document"],
    ["a.md", "document"],
    ["a.png", "image"],
    ["a.jpg", "image"],
    ["a.jpeg", "image"],
    ["a.webp", "image"],
    ["a.heic", "image"],
    ["a.gif", "image"],
    ["a.mp4", "video"],
    ["a.mov", "video"],
    ["a.m4v", "video"],
    ["a.webm", "video"],
  ])("%s is a %s", (name, kind) => {
    expect(classifyStudyFile(name)).toEqual({ ok: true, kind })
  })

  it("reads the extension in lower case", () => {
    expect(classifyStudyFile("Notes.PDF")).toEqual({ ok: true, kind: "pdf" })
  })

  it("uses the last extension of a dotted name", () => {
    expect(classifyStudyFile("week 1.final.docx")).toEqual({ ok: true, kind: "document" })
  })

  it.each(["deck.ppt", "deck.pptx", "deck.key", "DECK.KEY"])("%s gets the slides message", (name) => {
    expect(classifyStudyFile(name)).toEqual({ ok: false, reason: SLIDES })
  })

  it.each(["virus.exe", "noext", "trailingdot.", ".pdf.bak"])("%s is refused as unsupported", (name) => {
    expect(classifyStudyFile(name)).toEqual({ ok: false, reason: UNSUPPORTED })
  })

  it("limit is 200 MB", () => {
    expect(STUDY_MAX_UPLOAD_BYTES).toBe(209715200)
  })
})
