import { describe, it, expect } from "vitest"
import { parseWebloc, planStudyUpload } from "@/lib/study/folder-map"

const MB = 1024 * 1024
const e = (path: string, size = 1000) => ({ path, size })
const none = () => null

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>URL</key>
	<string>https://www.loom.com/share/abc123</string>
</dict>
</plist>`

describe("parseWebloc", () => {
  it("reads the URL from a real plist", () => {
    expect(parseWebloc(PLIST)).toBe("https://www.loom.com/share/abc123")
  })
  it("finds a Loom URL in a binary plist", () => {
    const bin = "bplist00\xd1\x01\x02SURL_\x10\x23https://www.loom.com/share/abc123def\x08\x0b\x00\x00junk"
    expect(parseWebloc(bin)).toBe("https://www.loom.com/share/abc123def")
  })
  it("returns null for a binary plist with no Loom URL", () => {
    expect(parseWebloc("bplist00\xd1_\x10\x1ahttps://www.youtube.com/watch?v=1junk")).toBeNull()
  })
  it("returns null when there is no URL key", () => {
    expect(parseWebloc("<plist><dict></dict></plist>")).toBeNull()
  })
})

describe("planStudyUpload", () => {
  it("folds deeper folders into the module title", () => {
    const { courses } = planStudyUpload([e("Course/Week 1/Day 2/a.pdf")], none)
    expect(courses).toHaveLength(1)
    expect(courses[0].title).toBe("Course")
    expect(courses[0].modules[0].title).toBe("Week 1 / Day 2")
    expect(courses[0].modules[0].items).toEqual([
      { kind: "file", path: "Course/Week 1/Day 2/a.pdf", fileKind: "pdf", size: 1000 },
    ])
    expect(courses[0].modules[0]).not.toHaveProperty("lessons")
  })

  it("puts a file in the top folder in loose", () => {
    const { courses } = planStudyUpload([e("Course/intro.pdf")], none)
    expect(courses[0].modules).toEqual([])
    expect(courses[0].loose).toHaveLength(1)
  })

  it("skips junk files and empty files without refusing them", () => {
    const r = planStudyUpload(
      [
        e("C/.DS_Store"),
        e("C/m/._x.pdf"),
        e("C/Thumbs.db"),
        e("C/desktop.ini"),
        e("C/m/empty.pdf", 0),
        e("C/m/ok.pdf"),
      ],
      none,
    )
    expect(r.refused).toEqual([])
    expect(r.courses[0].modules[0].items.map((i) => i.path)).toEqual(["C/m/ok.pdf"])
  })

  it("turns a Loom webloc into a loom item", () => {
    const { courses } = planStudyUpload([e("C/m/talk.webloc")], () => "https://www.loom.com/share/abc")
    expect(courses[0].modules[0].items[0]).toEqual({
      kind: "loom",
      path: "C/m/talk.webloc",
      url: "https://www.loom.com/share/abc",
    })
  })

  it("refuses a webloc that is not Loom", () => {
    const r = planStudyUpload([e("C/m/yt.webloc")], () => "https://www.youtube.com/watch?v=1")
    expect(r.refused).toEqual([
      {
        path: "C/m/yt.webloc",
        reason: "Only Loom links can be added. If this link is to a video, download the video and add that.",
      },
    ])
    expect(r.courses).toEqual([])
  })

  it("refuses a webloc it cannot read", () => {
    const r = planStudyUpload([e("C/m/x.webloc")], none)
    expect(r.refused[0].reason).toBe(
      "Only Loom links can be added. If this link is to a video, download the video and add that.",
    )
  })

  it("refuses slides with the classifier's message", () => {
    const r = planStudyUpload([e("C/m/deck.pptx")], none)
    expect(r.refused).toEqual([
      {
        path: "C/m/deck.pptx",
        reason: "Slides can't be read directly. Save it as a PDF first, then upload the PDF.",
      },
    ])
  })

  it("refuses a file over 200 MB, and a video over 5 GB or 4 hours", () => {
    const video = (path: string, size: number, seconds: number | null) => ({ ...e(path, size), seconds })
    const r = planStudyUpload(
      [
        e("C/m/big.pdf", 201 * MB),
        video("C/m/fine.mp4", 4000 * MB, 4 * 3600),
        video("C/m/unknown.mp4", 201 * MB, null),
        video("C/m/huge.mp4", 5121 * MB, 60),
        video("C/m/long.mp4", 10 * MB, 4 * 3600 + 60),
      ],
      none,
    )
    expect(r.refused).toEqual([
      { path: "C/m/big.pdf", reason: "This file is over 200 MB. Split it into parts, then add them." },
      { path: "C/m/huge.mp4", reason: "This video is over 5 GB. Cut it into parts, then add them." },
      { path: "C/m/long.mp4", reason: "This video is over 4 hours. Cut it into parts, then add them." },
    ])
    expect(r.courses[0].modules[0].items.map((i) => i.path)).toEqual(["C/m/fine.mp4", "C/m/unknown.mp4"])
  })

  it("sorts names in natural order", () => {
    const { courses } = planStudyUpload(
      [e("C/Week 10/a.pdf"), e("C/Week 2/b.pdf"), e("C/Week 2/lesson 10.pdf"), e("C/Week 2/lesson 9.pdf")],
      none,
    )
    expect(courses[0].modules.map((m) => m.title)).toEqual(["Week 2", "Week 10"])
    expect(courses[0].modules[0].items.map((i) => i.path)).toEqual([
      "C/Week 2/b.pdf",
      "C/Week 2/lesson 9.pdf",
      "C/Week 2/lesson 10.pdf",
    ])
  })

  it("makes one course per top folder", () => {
    const { courses } = planStudyUpload([e("A/m/a.pdf"), e("B/m/b.pdf")], none)
    expect(courses.map((c) => c.title)).toEqual(["A", "B"])
  })

  it("puts files dropped with no folder in one course with an empty title", () => {
    const { courses } = planStudyUpload([e("a.pdf"), e("b.png")], none)
    expect(courses).toHaveLength(1)
    expect(courses[0].title).toBe("")
    expect(courses[0].loose).toHaveLength(2)
    expect(courses[0].modules).toEqual([])
  })

  it("skips every dotfile without refusing it", () => {
    const r = planStudyUpload([e("C/m/.gitkeep"), e("C/m/.localized"), e("C/m/ok.pdf")], none)
    expect(r.refused).toEqual([])
    expect(r.courses[0].modules[0].items).toHaveLength(1)
  })

  it("cuts course and module titles to 200 characters", () => {
    const long = "x".repeat(250)
    const { courses } = planStudyUpload([e(`${long}/${long}/${long}.pdf`)], none)
    expect(courses[0].title).toHaveLength(200)
    expect(courses[0].modules[0].title).toHaveLength(200)
  })
})
