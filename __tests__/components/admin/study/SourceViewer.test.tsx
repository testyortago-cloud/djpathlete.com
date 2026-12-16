// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import { SourceViewer } from "@/components/admin/study/SourceViewer"
import type { StudyFilePages } from "@/lib/study/file-pages"

const C = "00000000-0000-0000-0000-0000000000c1"
const file = { id: "f1", original_name: "Shoulder.pdf", kind: "pdf" as const, status: "ready" as const, page_count: 2 }
const pdf: StudyFilePages = {
  file,
  pages: [
    { n: 1, text: "Serratus anterior", imageUrl: "https://signed.example/1.webp", readBy: "text" },
    { n: 2, text: "A diagram of the scapula", imageUrl: "https://signed.example/2.webp", readBy: "vision" },
  ],
  sections: [],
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
    render(<SourceViewer courseId={C} fileName="Shoulder.pdf" data={pdf} initialPage={null} />)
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

  it("opens at ?page=N", () => {
    render(<SourceViewer courseId={C} fileName="Shoulder.pdf" data={pdf} initialPage={2} />)
    expect(scrolled).toEqual(["page-2"])
  })

  it("a document shows its sections with headings", () => {
    const doc = {
      file: { ...file, kind: "document" as const },
      pages: [],
      sections: [{ heading: "Cues", text: "Ribs down" }],
    }
    render(<SourceViewer courseId={C} fileName="Notes.docx" data={doc} initialPage={null} />)
    expect(screen.getByRole("heading", { name: "Cues" })).toBeTruthy()
    expect(screen.getByText("Ribs down")).toBeTruthy()
    expect(screen.queryByRole("combobox")).toBeNull()
  })

  it("a file not read yet says so", () => {
    render(<SourceViewer courseId={C} fileName="Notes.docx" data={null} initialPage={null} />)
    expect(screen.getByText(/hasn't been read yet/)).toBeTruthy()
  })
})
