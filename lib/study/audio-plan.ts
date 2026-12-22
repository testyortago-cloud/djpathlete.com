// lib/study/audio-plan.ts — what an audio run would make from a course's finished report right now, and what that costs.
// Spends nothing. Server only.
import { getStudyOutput } from "@/lib/db/study-outputs"
import { checkCost, costLabel, MOST_PASSAGE_TOKENS } from "@/lib/study/estimate"
import { countWords, sourceHash, type WrittenSection } from "@/lib/study/overview-plan"
import type { ReportContent } from "@/lib/study/report-plan"

/** TWIN of the same types in functions/src/study/generate-audio.ts (functions/ cannot import lib/). */
export interface AudioLine {
  text: string
  cites: string[]
  /** A chapter's title, or the name of one of its lists. It has no sources. */
  heading?: true
}
export interface AudioContent {
  /** One mp3 in Storage. Each run writes a new one. */
  audio_path: string
  seconds: number
  /** The generated_at of the report it was made from. */
  report_generated_at: string | null
  chapters: { title: string; start_seconds: number; lines: AudioLine[] }[]
  fallback_lines: number
}
export interface AudioDraft {
  chapters: {
    source_hash: string
    lines: string[]
    fallback_lines: number
    pieces: { hash: string; path: string; seconds: number; words: number }[]
  }[]
}

/** One chapter, as generateAudio will see it. */
export interface AudioPart {
  source_hash: string
  words: number
  lines: number
}

/** The report's chapters that have lines. TWIN of audioChapters in functions/src/study/generate-audio.ts. */
export function audioChapters(
  report: ReportContent | null,
): { title: string; source_hash: string; sections: WrittenSection[] }[] {
  return (report?.modules ?? [])
    .flatMap((m) => m.chapters)
    .map(({ title, sections }) => ({ title, sections: sections.filter((s) => s.lines.length > 0) }))
    .filter((c) => c.sections.length > 0)
    .map((c) => {
      const exact = [c.title, ...c.sections.map((s) => [s.key, ...s.lines.map((l) => [l.text, ...l.cites])])]
      return { ...c, source_hash: sourceHash([JSON.stringify(exact)]) }
    })
}

/** Unread files are the report's business, not the audio's. */
export async function loadAudioPlan(
  businessId: string,
  courseId: string,
): Promise<{ parts: AudioPart[]; unreadFiles: number }> {
  const report = await getStudyOutput(businessId, courseId, "report")
  return {
    parts: audioChapters(report?.content ?? null).map(({ title, sections, source_hash }) => {
      const lines = sections.flatMap((s) => s.lines)
      return { source_hash, words: countWords([{ text: title }, ...lines]), lines: lines.length }
    }),
    unreadFiles: 0,
  }
}

/** The price of VOICE in functions/src/study/speak.ts, for a minute. */
export const USD_PER_MINUTE = 0.0136
/**
 * Slower than most voices, and with no words counted for the units and symbols that get longer when said. The
 * slowest chapter heard so far ran at 111 words a minute (functions/src/study/speak.ts): at 120 a resumed audio
 * could cost about 8% more than shown.
 */
const WORDS_PER_MINUTE = 110
/** Rewording one line by Haiku (about 2,000 tokens read and 60 written, set high), and its check by Sonnet. */
const USD_PER_LINE = 0.00025 + checkCost(1, MOST_PASSAGE_TOKENS)

/** The cost of what is not already in `draft` (pass null for a fresh run). */
export function estimateAudio(parts: AudioPart[], draft: AudioDraft | null): { usd: number; label: string } {
  const made = new Map(draft?.chapters.map((c) => [c.source_hash, c]))
  let usd = 0
  for (const { source_hash, words, lines } of parts) {
    const before = made.get(source_hash)
    if (!before) usd += lines * USD_PER_LINE
    const spoken = before?.pieces.reduce((n, p) => n + p.words, 0) ?? 0
    const toSpeak = before ? countWords(before.lines.map((text) => ({ text }))) : words
    usd += (Math.max(0, toSpeak - spoken) / WORDS_PER_MINUTE) * USD_PER_MINUTE
  }
  return { usd, label: costLabel(usd) }
}
