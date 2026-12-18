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

  it("points a PDF page and an image at the page's picture, and a Word passage at nothing", () => {
    expect(chunkStudyPages(pdf([{ n: 3, text: "hello there" }]), file)[0].snapshot_path).toBe(`${DIR}/pages/3.webp`)
    const image: ChunkableDoc = {
      kind: "image",
      pages: [{ n: 1, text: "whiteboard notes", image: "pages/1.webp", readBy: "vision" }],
    }
    // Not the upload: an iPhone's .heic does not show in most browsers.
    const heic = { ...file, storage_path: `${DIR}-photo.heic` }
    expect(chunkStudyPages(image, heic)[0].snapshot_path).toBe(`${DIR}/pages/1.webp`)
    const docx: ChunkableDoc = { kind: "document", pages: [], sections: [{ heading: "", text: "words here" }] }
    expect(chunkStudyPages(docx, file)[0].snapshot_path).toBeNull()
  })
})

describe("chunkStudyPages: a Loom's timed lines", () => {
  /** count lines, each `len` seconds long and `words` words, starting at 0. */
  const timed = (count: number, len: number, words = 10) =>
    Array.from({ length: count }, (_, i) => ({
      start: i * len,
      end: (i + 1) * len,
      text: prose(words, `s${i}w`).replace(/\n+/g, " "),
    }))
  const loom = (segments: NonNullable<ChunkableDoc["segments"]>): ChunkableDoc => ({
    kind: "loom",
    pages: [],
    segments,
  })

  it("groups lines into windows of 60 to 90 seconds, cut only between lines", () => {
    const segments = timed(30, 7) // 210 s of 7-second lines
    const out = chunkStudyPages(loom(segments), file)
    const edges = new Set(segments.flatMap((s) => [s.start, s.end]))
    for (const [i, p] of out.entries()) {
      const length = p.end_seconds! - p.start_seconds!
      expect(length).toBeLessThanOrEqual(90)
      if (i < out.length - 1) expect(length).toBeGreaterThanOrEqual(60)
      expect(edges.has(p.start_seconds!) && edges.has(p.end_seconds!)).toBe(true)
    }
    expect(out[0]).toMatchObject({ start_seconds: 0, end_seconds: 84 }) // 12 lines; a 13th would make 91 s
    expectWordsIntact(segments.map((s) => s.text).join(" "), out)
  })

  it("a single 120-second line is one passage of its own", () => {
    const segments = [
      { start: 0, end: 20, text: "First short line here." },
      { start: 20, end: 140, text: prose(60, "long").replace(/\n+/g, " ") },
      { start: 140, end: 150, text: "Last short line here." },
    ]
    const out = chunkStudyPages(loom(segments), file)
    expect(out.map((p) => [p.start_seconds, p.end_seconds])).toEqual([
      [0, 20],
      [20, 140],
      [140, 150],
    ])
  })

  it("no passage is over 400 words: a long line is cut at its sentences and each piece keeps the line's times", () => {
    const segments = [...timed(3, 5, 150), { start: 15, end: 60, text: prose(900, "big").replace(/\n+/g, " ") }]
    const out = chunkStudyPages(loom(segments), file)
    for (const p of out) expect(countWords(p.text)).toBeLessThanOrEqual(MAX_PASSAGE_WORDS)
    const big = out.filter((p) => p.text.includes("big0") || p.text.includes("big899") || /\bbig\d+/.test(p.text))
    expect(big.length).toBeGreaterThan(2)
    for (const p of big) expect([p.start_seconds, p.end_seconds]).toEqual([15, 60])
    // 3 lines of 150 words: two fit in one window, the third would make 450.
    expect(out[0]).toMatchObject({ start_seconds: 0, end_seconds: 10 })
    expectWordsIntact(segments.map((s) => s.text).join(" "), out)
  })

  it("every passage keeps its start and end, with no page and no picture", () => {
    const out = chunkStudyPages(loom(timed(5, 30)), file)
    expect(out.length).toBeGreaterThan(0)
    for (const p of out) {
      expect(typeof p.start_seconds).toBe("number")
      expect(typeof p.end_seconds).toBe("number")
      expect(p.page_number).toBeNull()
      expect(p.snapshot_path).toBeNull()
    }
  })

  it("a page or a section has no times", () => {
    expect(chunkStudyPages(pdf([{ n: 1, text: "hello there" }]), file)[0]).toMatchObject({
      start_seconds: null,
      end_seconds: null,
    })
  })
})

describe("a video's passages", () => {
  const at = (start: number) => ({ start, end: start + 5, text: "A made-up line about nothing much." })
  const video = (extra: Partial<ChunkableDoc> = {}): ChunkableDoc => ({
    kind: "video",
    pages: [],
    segments: [at(3), at(130), at(614.9)],
    ...extra,
  })
  const dir = `study/${file.business_id}/${file.course_id}/${file.id}`
  const shots = (doc: ChunkableDoc) => chunkStudyPages(doc, file).map((p) => p.snapshot_path)

  it("point at the picture at or before where they start", () => {
    expect(shots(video())).toEqual([`${dir}/frames/0.webp`, `${dir}/frames/120.webp`, `${dir}/frames/600.webp`])
  })

  it("never point past the last picture, and have none when none could be taken", () => {
    expect(shots(video({ frames: { count: 10, everySeconds: 15 } }))[2]).toBe(`${dir}/frames/135.webp`)
    expect(shots(video({ framesError: "No pictures could be taken from this video." }))).toEqual([null, null, null])
  })

  it("a Loom's still have none", () => {
    expect(shots(video({ kind: "loom" }))).toEqual([null, null, null])
  })
})
