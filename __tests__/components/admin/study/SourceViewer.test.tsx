// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const refresh = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
import { SourceViewer, lineAt } from "@/components/admin/study/SourceViewer"
import type { StudyFilePages } from "@/lib/study/file-pages"
import { THERE } from "./connection"

const C = "00000000-0000-0000-0000-0000000000c1"
const file = {
  id: "f1",
  original_name: "Shoulder.pdf",
  kind: "pdf" as const,
  status: "ready" as const,
  status_reason: null as string | null,
  page_count: 2,
  source_url: null,
}
/** The page's own file row for a read file: the read data's file, and no reason. */
const asFile = (d: StudyFilePages) => ({ ...d.file, status_reason: null })
const pdf: StudyFilePages = {
  file,
  pages: [
    { n: 1, text: "Serratus anterior", imageUrl: "https://signed.example/1.webp", readBy: "text" },
    { n: 2, text: "A diagram of the scapula", imageUrl: "https://signed.example/2.webp", readBy: "vision" },
  ],
  sections: [],
  segments: [],
}

const scrolled: string[] = []
beforeEach(() => {
  scrolled.length = 0
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
    scrolled.push(this.id)
  })
})

describe("SourceViewer", () => {
  it("shows each page's picture beside its words, numbered, with the picture note only on vision pages", () => {
    render(<SourceViewer courseId={C} file={file} fileName="Shoulder.pdf" data={pdf} initialPage={null} />)
    expect(screen.getByRole("link", { name: /back to the course/i }).getAttribute("href")).toBe(
      `/admin/study/courses/${C}`,
    )
    const p1 = screen.getByRole("region", { name: "Page 1 of 2" })
    const p2 = screen.getByRole("region", { name: "Page 2 of 2" })
    expect(p1.querySelector("img")!.getAttribute("src")).toBe("https://signed.example/1.webp")
    expect(p1.textContent).toContain("Serratus anterior")
    expect(p1.textContent).not.toContain("Read from the picture")
    expect(p2.textContent).toContain("Read from the picture")
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Page 1 of 2", "Page 2 of 2"])
    expect(scrolled).toEqual([])
  })

  it("puts the PDF's broken lines back together, and leaves the lines of a page read from its picture", () => {
    const text = "•\nMedial border of \nscapula\n(especially inferiorly)"
    const labels = "Ilium\nlacunar ligament\npubis"
    const data = {
      ...pdf,
      pages: [
        { ...pdf.pages[0], text },
        { ...pdf.pages[1], text: labels },
      ],
    }
    render(<SourceViewer courseId={C} file={file} fileName="Shoulder.pdf" data={data} initialPage={null} />)
    const words = (name: string) => screen.getByRole("region", { name }).querySelector("img + div")!.textContent
    expect(words("Page 1 of 2")).toBe("• Medial border of scapula (especially inferiorly)")
    expect(words("Page 2 of 2")).toBe(labels)
  })

  it("opens at ?page=N", () => {
    render(<SourceViewer courseId={C} file={file} fileName="Shoulder.pdf" data={pdf} initialPage={2} />)
    expect(scrolled).toEqual(["page-2"])
  })

  it("a document shows its sections with headings", () => {
    const doc = {
      file: { ...file, kind: "document" as const },
      pages: [],
      sections: [{ heading: "Cues", text: "Ribs down" }],
      segments: [],
    }
    render(<SourceViewer courseId={C} file={asFile(doc)} fileName="Notes.docx" data={doc} initialPage={null} />)
    expect(screen.getByRole("heading", { name: "Cues" })).toBeTruthy()
    expect(screen.getByText("Ribs down")).toBeTruthy()
    expect(screen.queryByRole("combobox")).toBeNull()
  })

  const LOOM = "https://www.loom.com/share/abc123"
  const loom: StudyFilePages = {
    file: { ...file, kind: "loom", page_count: null, source_url: `${LOOM}?sid=1` },
    pages: [],
    sections: [],
    segments: [
      { start: 0, end: 12, text: "A made-up opening line." },
      { start: 12, end: 250, text: "A made-up middle line." },
      { start: 250, end: 260, text: "A made-up closing line." },
    ],
  }

  it("a Loom shows Open in Loom and each line with its time, linking to that moment in a new tab", () => {
    render(<SourceViewer courseId={C} file={asFile(loom)} fileName="Talk" data={loom} initialPage={null} />)
    const open = screen.getByRole("link", { name: "Open in Loom" })
    expect(open.getAttribute("href")).toBe(`${LOOM}?sid=1`)
    const lines = within(screen.getByRole("list", { name: "Transcript" })).getAllByRole("listitem")
    expect(lines.map((l) => l.textContent)).toEqual([
      "0:00A made-up opening line.",
      "0:12A made-up middle line.",
      "4:10A made-up closing line.",
    ])
    const at = screen.getByRole("link", { name: "Open the Loom at 4:10" })
    expect(at.getAttribute("href")).toBe(`${LOOM}?t=250`)
    expect(at.getAttribute("target")).toBe("_blank")
    expect(at.getAttribute("rel")).toBe("noopener noreferrer")
    expect(document.querySelector("img, video, iframe")).toBeNull()
    expect(scrolled).toEqual([])
  })

  it("?t= scrolls to the line covering that second", () => {
    render(
      <SourceViewer
        courseId={C}
        file={asFile(loom)}
        fileName="Talk"
        data={loom}
        initialPage={null}
        initialSecond={100}
      />,
    )
    expect(scrolled).toEqual(["line-1"])
  })

  describe("a source link names the whole stretch, ?t= to ?to=", () => {
    const line = (start: number, end: number) => ({ start, end, text: `A made-up line at ${start}.` })
    const show = (segments: StudyFilePages["segments"], initialSecond: number, initialUntil: number | null) =>
      render(
        <SourceViewer
          courseId={C}
          file={asFile(loom)}
          fileName="Talk"
          data={{ ...loom, segments }}
          initialPage={null}
          initialSecond={initialSecond}
          initialUntil={initialUntil}
        />,
      )
    const marked = () =>
      screen
        .getAllByRole("listitem")
        .filter((l) => l.className.split(" ").includes("bg-accent/15"))
        .map((l) => l.id)

    it("marks every line in it and no other, and goes to its first line", () => {
      show([line(0, 12), line(12, 40), line(40, 90), line(90, 100)], 12, 90)
      expect(marked()).toEqual(["line-1", "line-2"])
      expect(scrolled).toEqual(["line-1"])
    })

    it("starts at its own first line when a video's times are not whole seconds", () => {
      show([line(240.2, 250.6), line(250.6, 255.31), line(255.31, 338.25), line(338.25, 340)], 250.6, 338.25)
      expect(marked()).toEqual(["line-1", "line-2"])
      expect(scrolled).toEqual(["line-1"])
    })

    it("holds a last line that starts at the second it ends", () => {
      // A Loom's times are whole seconds, so a short line can end where it starts.
      show([line(0, 90), line(90, 90), line(90, 100)], 0, 90)
      expect(marked()).toEqual(["line-0", "line-1"])
    })

    it("a link with no end, or one that no line fits, marks the line at its second", () => {
      const lines = [line(0, 12), line(12, 40), line(40, 90)]
      const { unmount } = show(lines, 20, null)
      expect(marked()).toEqual(["line-1"])
      unmount()
      show(lines, 20, 25)
      expect(marked()).toEqual(["line-1"])
      expect(scrolled).toEqual(["line-1", "line-1"])
    })

    it("a file opened with no time has nothing marked", () => {
      render(<SourceViewer courseId={C} file={asFile(loom)} fileName="Talk" data={loom} initialPage={null} />)
      expect(marked()).toEqual([])
    })
  })

  it("two lines at the same second are both shown, with ids of their own", () => {
    const twice = { ...loom, segments: [...loom.segments, { start: 250, end: 260, text: "Same second." }] }
    render(
      <SourceViewer
        courseId={C}
        file={asFile(twice)}
        fileName="Talk"
        data={twice}
        initialPage={null}
        initialSecond={250}
      />,
    )
    const ids = screen.getAllByRole("listitem").map((l) => l.id)
    expect(new Set(ids).size).toBe(4)
    expect(scrolled).toEqual(["line-3"])
  })

  it("lineAt picks the last line starting at or before the second", () => {
    expect(lineAt(loom.segments, 0)?.start).toBe(0)
    expect(lineAt(loom.segments, 249)?.start).toBe(12)
    expect(lineAt(loom.segments, 9999)?.start).toBe(250)
    expect(lineAt([{ start: 5, end: 9, text: "x" }], 2)).toBeNull()
  })

  const talk: StudyFilePages = {
    ...loom,
    file: { ...loom.file, kind: "video", source_url: null },
    videoUrl: "https://signed.example/talk.mp4?sig=1",
  }

  it("a video plays above its transcript, and a time plays it from there", () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue()
    render(<SourceViewer courseId={C} file={asFile(talk)} fileName="Talk.mp4" data={talk} initialPage={null} />)
    const player = screen.getByLabelText<HTMLVideoElement>("Talk.mp4")
    expect(player.getAttribute("src")).toBe("https://signed.example/talk.mp4?sig=1")
    expect(player.getAttribute("preload")).toBe("metadata")
    expect(player.hasAttribute("controls")).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Play from 4:10" }))
    expect(player.currentTime).toBe(250)
    expect(play).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("link", { name: /Loom/ })).toBeNull()
    expect(screen.queryByText(/No pictures/)).toBeNull()
    // A line that the keyboard goes to stops below the video.
    expect(document.querySelector("style")!.textContent).toContain("scroll-padding-top: calc(45vh + 6rem)")
  })

  it("?t= opens a video at that second and scrolls to its line", () => {
    render(
      <SourceViewer
        courseId={C}
        file={asFile(talk)}
        fileName="Talk.mp4"
        data={talk}
        initialPage={null}
        initialSecond={100}
      />,
    )
    expect(screen.getByLabelText("Talk.mp4").getAttribute("src")).toBe("https://signed.example/talk.mp4?sig=1#t=100")
    expect(scrolled).toEqual(["line-1"])
  })

  it("a video with no pictures says so", () => {
    const framesError = "No pictures could be taken from this video."
    render(
      <SourceViewer
        courseId={C}
        file={asFile(talk)}
        fileName="Talk.mp4"
        data={{ ...talk, framesError }}
        initialPage={null}
      />,
    )
    expect(screen.getByText(framesError)).toBeTruthy()
  })

  it("a file not read yet says so, and points at Read files, which reads it", () => {
    render(
      <SourceViewer
        file={{ ...file, kind: "document", status: "uploaded" }}
        courseId={C}
        fileName="Notes.docx"
        data={null}
        initialPage={null}
      />,
    )
    expect(screen.getByText(/hasn't been read yet/)).toBeTruthy()
    expect(screen.getByText(/Read files/)).toBeTruthy()
  })

  describe("a Loom with no transcript", () => {
    const LOOM = "https://www.loom.com/share/abc123"
    const loom = { ...file, id: "f9", kind: "loom" as const, status: "uploaded" as const, source_url: LOOM }
    const view = () =>
      render(<SourceViewer file={loom} courseId={C} fileName="Myth of Balancing" data={null} initialPage={null} />)

    it("offers the transcript box and Open in Loom, not a Read files button that is not there", () => {
      view()
      expect(screen.getByText("Study reads a Loom from its transcript.")).toBeTruthy()
      expect(screen.getByRole("button", { name: "Paste the transcript: Myth of Balancing" })).toBeTruthy()
      expect(screen.getAllByRole("link", { name: /Open in Loom/ })[0].getAttribute("href")).toBe(LOOM)
      expect(screen.queryByText(/Read files/)).toBeNull()
    })

    it("saving sends the transcript and refreshes the page", async () => {
      const calls: { method: string; url: string; body: unknown }[] = []
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
          if (init?.method === "OPTIONS") return THERE()
          calls.push({ method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null })
          return new Response(JSON.stringify({ status: "processing" }), { status: 200 })
        }),
      )
      view()
      fireEvent.click(screen.getByRole("button", { name: "Paste the transcript: Myth of Balancing" }))
      const dialog = await screen.findByRole("dialog")
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Transcript" }), {
        target: { value: "0:00 A made-up line." },
      })
      fireEvent.click(within(dialog).getByRole("button", { name: "Save and read" }))
      await waitFor(() =>
        expect(calls).toEqual([
          { method: "PUT", url: "/api/admin/study/files/f9/transcript", body: { text: "0:00 A made-up line." } },
        ]),
      )
      await waitFor(() => expect(refresh).toHaveBeenCalled())
    })
  })

  describe("a Loom whose transcript could not be read", () => {
    const LOOM = "https://www.loom.com/share/abc123"
    const REASON = "A made-up reason: the transcript had no times."
    const bad = (status: "unreadable" | "failed") => ({
      ...file,
      id: "f9",
      kind: "loom" as const,
      status,
      status_reason: REASON,
      source_url: LOOM,
    })

    it("unreadable, with its empty transcript saved: says why and offers Paste again", () => {
      const empty: StudyFilePages = { file: bad("unreadable"), pages: [], sections: [], segments: [] }
      render(
        <SourceViewer
          file={bad("unreadable")}
          courseId={C}
          fileName="Myth of Balancing"
          data={empty}
          initialPage={null}
        />,
      )
      expect(screen.getByText(REASON)).toBeTruthy()
      expect(screen.getByRole("button", { name: "Paste again: Myth of Balancing" })).toBeTruthy()
      expect(screen.queryByText(/Read files/)).toBeNull()
    })

    it("failed, with nothing saved: says why and offers Paste again, not Read files", () => {
      render(
        <SourceViewer file={bad("failed")} courseId={C} fileName="Myth of Balancing" data={null} initialPage={null} />,
      )
      expect(screen.getByText(REASON)).toBeTruthy()
      expect(screen.getByRole("button", { name: "Paste again: Myth of Balancing" })).toBeTruthy()
      expect(screen.queryByText(/Read files/)).toBeNull()
    })

    it("a read Loom offers no box: its lines are the page", () => {
      const read: StudyFilePages = {
        file: { ...bad("unreadable"), status: "ready" },
        pages: [],
        sections: [],
        segments: [{ start: 0, end: 5, text: "A made-up line." }],
      }
      render(
        <SourceViewer
          file={{ ...bad("unreadable"), status: "ready", status_reason: null }}
          courseId={C}
          fileName="Myth of Balancing"
          data={read}
          initialPage={null}
        />,
      )
      expect(screen.getByText("A made-up line.")).toBeTruthy()
      expect(screen.queryByRole("button", { name: /Paste/ })).toBeNull()
    })
  })

  it("a file being read says so, and not to press Read files", () => {
    render(
      <SourceViewer
        file={{ ...file, kind: "loom", status: "processing" }}
        courseId={C}
        fileName="Myth of Balancing"
        data={null}
        initialPage={null}
      />,
    )
    expect(screen.getByText("Study is reading this file.")).toBeTruthy()
    expect(screen.queryByText(/Read files/)).toBeNull()
  })
})
