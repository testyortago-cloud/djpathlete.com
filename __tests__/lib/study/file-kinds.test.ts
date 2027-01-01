// @vitest-environment node
import { describe, it, expect } from "vitest"
import { classifyStudyFile, STUDY_MAX_UPLOAD_BYTES, studyLengthRefusal, studySizeRefusal } from "@/lib/study/file-kinds"

const SLIDES = "Slides can't be read directly. Save it as a PDF first, then upload the PDF."
const IPHONE = "Study can't read this kind of iPhone photo. Take a screenshot of it, or save it as a JPG, and add that."
const UNSUPPORTED = "Study can't read this kind of file. If you can, save it as a PDF and add that."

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

  // An iPhone photo went up and then could not be read: the reader has no HEIC.
  it.each(["IMG_0412.HEIC", "a.heif"])("%s gets the iPhone photo message", (name) => {
    expect(classifyStudyFile(name)).toEqual({ ok: false, reason: IPHONE })
  })

  it.each(["virus.exe", "noext", "trailingdot.", ".pdf.bak"])("%s is refused as unsupported", (name) => {
    expect(classifyStudyFile(name)).toEqual({ ok: false, reason: UNSUPPORTED })
  })

  it("limit is 200 MB", () => {
    expect(STUDY_MAX_UPLOAD_BYTES).toBe(209715200)
  })
})

describe("limits", () => {
  const GB = 1024 ** 3
  it("a video may be 5 GB, anything else 200 MB", () => {
    expect(studySizeRefusal("video", 5 * GB)).toBeNull()
    expect(studySizeRefusal("video", 5 * GB + 1)).toBe("This video is over 5 GB. Cut it into parts, then add them.")
    expect(studySizeRefusal("pdf", STUDY_MAX_UPLOAD_BYTES)).toBeNull()
    expect(studySizeRefusal("pdf", STUDY_MAX_UPLOAD_BYTES + 1)).toBe(
      "This file is over 200 MB. Split it into parts, then add them.",
    )
  })

  it("a video may be 4 hours long; a length nobody could read is let through", () => {
    expect(studyLengthRefusal(4 * 3600)).toBeNull()
    expect(studyLengthRefusal(4 * 3600 + 0.04)).toBeNull()
    expect(studyLengthRefusal(4 * 3600 + 60)).toBe("This video is over 4 hours. Cut it into parts, then add them.")
    expect(studyLengthRefusal(null)).toBeNull()
  })
})
