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

/** What the chunker reads. Video (P2.4) and Loom (P2.5) will add `segments` here; nothing reads it yet. */
export type ChunkableDoc = Pick<StudyPagesJson, "kind" | "pages" | "sections">

export interface StudyPassage {
  text: string
  page_number: number | null
  /** A path in the bucket: a PDF page's picture, or an image file itself. Null for a Word document. */
  snapshot_path: string | null
}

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
  file: Pick<StudyFileRow, "id" | "business_id" | "course_id" | "storage_path">,
): StudyPassage[] {
  const out: StudyPassage[] = []
  const dir = studyFileDir(file)

  for (const page of doc.pages) {
    const text = page.text.trim()
    if (!countWords(text)) continue
    const snapshot_path =
      doc.kind === "image" ? file.storage_path : page.image ? `${dir}/${page.image}` : null
    const pieces = countWords(text) <= MAX_PASSAGE_WORDS ? [text] : split(text, TARGET_PASSAGE_WORDS)
    for (const piece of pieces) out.push({ text: piece, page_number: page.n, snapshot_path })
  }

  for (const section of doc.sections ?? []) {
    const body = section.text.trim()
    if (!countWords(body)) continue
    const heading = words(section.heading).slice(0, MAX_HEADING_WORDS).join(" ")
    const target = Math.min(TARGET_PASSAGE_WORDS, MAX_PASSAGE_WORDS - countWords(heading))
    for (const piece of split(body, target)) {
      out.push({ text: heading ? `${heading}\n${piece}` : piece, page_number: null, snapshot_path: null })
    }
  }
  return out
}
