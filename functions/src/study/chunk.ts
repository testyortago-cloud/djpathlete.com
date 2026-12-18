// functions/src/study/chunk.ts — turn a read file (pages.json) into passages that search and the AI steps can cite.
// Pure: no I/O. indexStudyFile (index-file.ts) numbers the passages, embeds and tags them, and stores them.
import type { StudyFileRow } from "./process-file.js"
import { countWords, studyFileDir, type StudyPagesJson } from "./output.js"

/** A page up to this many words is one passage; nothing produced here is longer. */
export const MAX_PASSAGE_WORDS = 400
/** A longer page, and every Word section, is cut into passages of about this many words. */
export const TARGET_PASSAGE_WORDS = 250
/** A section heading is put in front of each of its passages; a heading longer than this is cut short. */
const MAX_HEADING_WORDS = 50

/** The timed lines of a Loom or a video are grouped into passages of about this long, cut only between lines. */
export const MAX_WINDOW_SECONDS = 90

/** A video has a picture every this many seconds, named by its second: frames/0.webp, frames/15.webp, … */
export const FRAME_SECONDS = 15

/** What the chunker reads. A Loom and a video have `segments`. */
export type ChunkableDoc = Pick<StudyPagesJson, "kind" | "pages" | "sections" | "segments" | "frames" | "framesError">

export interface StudyPassage {
  text: string
  page_number: number | null
  /** A path in the bucket: a page's picture (an image file is its own one page), or a video's frame. Null for a document or a Loom. */
  snapshot_path: string | null
  /** Where in the recording the passage is, in seconds. Null for anything that is not a recording. */
  start_seconds: number | null
  end_seconds: number | null
}

const NO_TIME = { start_seconds: null, end_seconds: null }

// Paragraph edges first, then line edges, then sentence edges. Each split is at whitespace, so no word is cut.
const EDGES = [/\n\s*\n/, /\n/, /(?<=[.!?])\s+/]
const JOIN = ["\n\n", "\n", " "]

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean)
}

/** Cut text into pieces of at most `target` words, at the coarsest edge that works. */
function split(text: string, target: number, level = 0): string[] {
  if (countWords(text) <= target) return [text]
  if (level === EDGES.length) {
    // One sentence longer than a passage: cut between words.
    const w = words(text)
    const out: string[] = []
    for (let i = 0; i < w.length; i += target) out.push(w.slice(i, i + target).join(" "))
    return out
  }
  const parts = text
    .split(EDGES[level])
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length < 2) return split(text, target, level + 1)

  const out: string[] = []
  let current: string[] = []
  let n = 0
  const flush = () => {
    if (current.length) out.push(current.join(JOIN[level]))
    current = []
    n = 0
  }
  for (const part of parts) {
    const w = countWords(part)
    if (w > target) {
      flush()
      out.push(...split(part, target, level + 1))
      continue
    }
    if (n + w > target) flush()
    current.push(part)
    n += w
  }
  flush()
  return out
}

export function chunkStudyPages(
  doc: ChunkableDoc,
  file: Pick<StudyFileRow, "id" | "business_id" | "course_id">,
): StudyPassage[] {
  const out: StudyPassage[] = []
  const dir = studyFileDir(file)

  for (const page of doc.pages) {
    const text = page.text.trim()
    if (!countWords(text)) continue
    // Never an image file's original: a browser may not show it (HEIC), and it can be many MB.
    const snapshot_path = page.image ? `${dir}/${page.image}` : null
    const pieces = countWords(text) <= MAX_PASSAGE_WORDS ? [text] : split(text, TARGET_PASSAGE_WORDS)
    for (const piece of pieces) out.push({ ...NO_TIME, text: piece, page_number: page.n, snapshot_path })
  }

  for (const section of doc.sections ?? []) {
    const body = section.text.trim()
    if (!countWords(body)) continue
    const heading = words(section.heading).slice(0, MAX_HEADING_WORDS).join(" ")
    const target = Math.min(TARGET_PASSAGE_WORDS, MAX_PASSAGE_WORDS - countWords(heading))
    for (const piece of split(body, target)) {
      out.push({ ...NO_TIME, text: heading ? `${heading}\n${piece}` : piece, page_number: null, snapshot_path: null })
    }
  }

  for (const passage of chunkSegments(doc.segments ?? [])) {
    out.push({ ...passage, snapshot_path: frameAt(doc, dir, passage.start_seconds!) })
  }
  return out
}

/**
 * The video picture at or before `second`. The pictures are taken after the passages are stored, so before that
 * (`frames` absent) this is where the picture will be; video-frames.ts corrects the passages if it is not there.
 */
function frameAt(doc: ChunkableDoc, dir: string, second: number): string | null {
  if (doc.kind !== "video" || doc.framesError) return null
  const wanted = Math.floor(second / FRAME_SECONDS)
  const n = doc.frames ? Math.min(wanted, doc.frames.count - 1) : wanted
  return `${dir}/frames/${n * FRAME_SECONDS}.webp`
}

/**
 * Timed lines grouped into windows of up to 90 seconds and 400 words, cut only between lines, so a window holds
 * 60 to 90 seconds whenever the lines allow it. A line longer than 90 seconds is a passage on its own; one over 400
 * words is cut at its sentences, and each piece keeps the line's times.
 */
function chunkSegments(segments: NonNullable<ChunkableDoc["segments"]>): StudyPassage[] {
  const out: StudyPassage[] = []
  let window: typeof segments = []
  let n = 0
  const flush = () => {
    if (window.length) {
      out.push({
        text: window.map((s) => s.text.trim()).join(" "),
        page_number: null,
        snapshot_path: null,
        start_seconds: window[0].start,
        end_seconds: window.at(-1)!.end,
      })
    }
    window = []
    n = 0
  }
  for (const seg of segments) {
    const w = countWords(seg.text)
    if (!w) continue
    if (seg.end - seg.start > MAX_WINDOW_SECONDS || w > MAX_PASSAGE_WORDS) {
      flush()
      const pieces = w > MAX_PASSAGE_WORDS ? split(seg.text.trim(), TARGET_PASSAGE_WORDS) : [seg.text.trim()]
      for (const piece of pieces) {
        out.push({
          text: piece,
          page_number: null,
          snapshot_path: null,
          start_seconds: seg.start,
          end_seconds: seg.end,
        })
      }
      continue
    }
    if (window.length && (seg.end - window[0].start > MAX_WINDOW_SECONDS || n + w > MAX_PASSAGE_WORDS)) flush()
    window.push(seg)
    n += w
  }
  flush()
  return out
}
