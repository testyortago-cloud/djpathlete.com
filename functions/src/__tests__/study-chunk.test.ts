import { describe, it, expect } from "vitest"
import { chunkStudyPages, MAX_PASSAGE_WORDS, type ChunkableDoc } from "../study/chunk.js"
import { countWords } from "../study/output.js"

const BIZ = "22222222-2222-2222-2222-222222222222"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const FILE = "00000000-0000-0000-0000-0000000000f1"
const DIR = `study/${BIZ}/${COURSE}/${FILE}`
const file = { id: FILE, business_id: BIZ, course_id: COURSE, storage_path: `${DIR}-scan.png` }

/** n distinct words ("w0 w1 ..."), in sentences of 12 words and paragraphs of 5 sentences. */
function prose(n: number, tag = "w"): string {
  const w = Array.from({ length: n }, (_, i) => `${tag}${i}`)
  const sentences: string[] = []
  for (let i = 0; i < w.length; i += 12) sentences.push(w.slice(i, i + 12).join(" ") + ".")
  const paras: string[] = []
  for (let i = 0; i < sentences.length; i += 5) paras.push(sentences.slice(i, i + 5).join(" "))
  return paras.join("\n\n")
}

const pdf = (pages: { n: number; text: string }[]): ChunkableDoc => ({
  kind: "pdf",
  pages: pages.map((p) => ({ ...p, image: `pages/${p.n}.webp`, readBy: "text" as const })),
})

/** Every word of the input, in order, appears whole in the passages: nothing cut, lost or duplicated. */
function expectWordsIntact(input: string, passages: { text: string }[], strip = "") {
  const got = passages.flatMap((p) => p.text.replace(strip, "").split(/\s+/).filter(Boolean))
  expect(got).toEqual(input.split(/\s+/).filter(Boolean))
}

describe("chunkStudyPages", () => {
  it("keeps a page of 400 words or fewer as one passage, with its page number", () => {
    const out = chunkStudyPages(
      pdf([
        { n: 1, text: prose(30) },
        { n: 2, text: prose(400) },
      ]),
      file,
    )
    expect(out).toHaveLength(2)
    expect(out.map((p) => p.page_number)).toEqual([1, 2])
  })

  it("splits a 1,500-word page into passages of at most 400 words, each keeping the page number", () => {
    const text = prose(1500)
    const out = chunkStudyPages(pdf([{ n: 7, text }]), file)
    expect(out.length).toBeGreaterThanOrEqual(6)
    for (const p of out) {
      expect(countWords(p.text)).toBeLessThanOrEqual(MAX_PASSAGE_WORDS)
      expect(countWords(p.text)).toBeGreaterThan(0)
      expect(p.page_number).toBe(7)
    }
    expectWordsIntact(text, out)
  })

  it("cuts at sentence edges when a page has no paragraph breaks", () => {
    const text = prose(1000).replace(/\n\n/g, " ")
    const out = chunkStudyPages(pdf([{ n: 1, text }]), file)
    for (const p of out) expect(p.text.trim().endsWith(".")).toBe(true)
    expectWordsIntact(text, out)
  })

  it("cuts one 1,500-word sentence between words, never inside one", () => {
    const text = Array.from({ length: 1500 }, (_, i) => `longword${i}`).join(" ")
    const out = chunkStudyPages(pdf([{ n: 1, text }]), file)
    for (const p of out) expect(countWords(p.text)).toBeLessThanOrEqual(MAX_PASSAGE_WORDS)
    expectWordsIntact(text, out)
  })

  it("skips a blank page and never makes an empty passage", () => {
    const out = chunkStudyPages(
      pdf([
        { n: 1, text: "   \n\n " },
        { n: 2, text: prose(20) },
      ]),
      file,
    )
    expect(out.map((p) => p.page_number)).toEqual([2])
    for (const p of out) expect(p.text.trim()).not.toBe("")
  })

  it("splits every Word section, starts each passage with its heading, and keeps each under 400 words", () => {
    const body = prose(1500, "s")
    const doc: ChunkableDoc = {
      kind: "document",
      pages: [],
      sections: [
        { heading: "Knee rehab phases", text: body },
        { heading: "Empty", text: "  " },
        { heading: "", text: "Intro text before any heading." },
      ],
    }
    const out = chunkStudyPages(doc, file)
    const knee = out.filter((p) => p.text.startsWith("Knee rehab phases\n"))
    expect(knee.length).toBeGreaterThanOrEqual(6)
    for (const p of out) {
      expect(countWords(p.text)).toBeLessThanOrEqual(MAX_PASSAGE_WORDS)
      expect(p.page_number).toBeNull()
    }
    expectWordsIntact(
      body,
      knee.map((p) => ({ text: p.text.slice("Knee rehab phases\n".length) })),
    )
    expect(out.some((p) => p.text.startsWith("Empty"))).toBe(false)
    expect(out.at(-1)!.text).toBe("Intro text before any heading.")
  })

  it("a 300-word section is still split near 250 words", () => {
    const out = chunkStudyPages({ kind: "document", pages: [], sections: [{ heading: "H", text: prose(300) }] }, file)
    expect(out).toHaveLength(2)
  })

  it("points a PDF page at its picture, an image at the file itself, and a Word passage at nothing", () => {
    expect(chunkStudyPages(pdf([{ n: 3, text: "hello there" }]), file)[0].snapshot_path).toBe(`${DIR}/pages/3.webp`)
    const image: ChunkableDoc = {
      kind: "image",
      pages: [{ n: 1, text: "whiteboard notes", image: "pages/1.webp", readBy: "vision" }],
    }
    expect(chunkStudyPages(image, file)[0].snapshot_path).toBe(file.storage_path)
    const docx: ChunkableDoc = { kind: "document", pages: [], sections: [{ heading: "", text: "words here" }] }
    expect(chunkStudyPages(docx, file)[0].snapshot_path).toBeNull()
  })
})
