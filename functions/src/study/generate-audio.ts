// functions/src/study/generate-audio.ts — a course's finished report, read aloud by one voice: each chapter's lines are
// reworded for the ear (spoken-lines.ts), spoken in pieces (speak.ts), and joined into one mp3 with a start time for each
// chapter. How a run starts, saves and ends is in run-write-up.ts.
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { SupabaseClient } from "@supabase/supabase-js"
import { addCost, costOfError } from "./ask-model.js"
import { StudyReadError } from "./failure-reason.js"
import type { ReportContent } from "./generate-report.js"
import { loadPassages } from "./load-passages.js"
import { studyBucket } from "./output.js"
import { Replaced, runOutput, sourceHash, type Output, type StudyRun, type WriteUpOutcome } from "./run-write-up.js"
import { cutPieces, pieceHash, speakPiece, VOICE, type Piece } from "./speak.js"
import { toSpokenLines } from "./spoken-lines.js"
import { joinSpeech, probeVideo, withWorkDir } from "./video-source.js"
import type { Section } from "./write-cited.js"

/** TWIN of the same types in lib/study/audio-plan.ts (functions/ cannot import lib/). */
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
  /** How many lines are spoken in the report's own words, because the reworded one could not be trusted. */
  fallback_lines: number
}
export interface AudioDraft {
  chapters: {
    /** Of the report's chapter: its title, lines and sources. */
    source_hash: string
    /** One spoken line for each of the report chapter's lines. */
    lines: string[]
    fallback_lines: number
    /** The pieces spoken so far. Each is a file that is removed once the run is done. */
    pieces: SpokenPiece[]
  }[]
}
interface SpokenPiece {
  hash: string
  path: string
  seconds: number
  words: number
}

/** TWIN of REPORT_FIRST in lib/study/audio-view.ts. */
export const REPORT_FIRST = "Make the report first. The audio is made from it."
export const AUDIO_FAILED = "Something went wrong making this audio. Press Try again."

const AT_ONCE = 3
/** Said before a chapter's two lists. What it teaches comes straight after its title. */
const JOINS: Record<string, string> = {
  tests_and_exercises: "Tests and exercises.",
  rules_of_thumb: "Rules of thumb.",
}

export interface AudioChapter {
  title: string
  source_hash: string
  sections: Section[]
}

/** The report's chapters that have lines. TWIN of audioChapters in lib/study/audio-plan.ts. */
export function audioChapters(report: ReportContent | null): AudioChapter[] {
  return (report?.modules ?? [])
    .flatMap((m) => m.chapters)
    .map(({ title, sections }) => ({ title, sections: sections.filter((s) => s.lines.length > 0) }))
    .filter((c) => c.sections.length > 0)
    .map((c) => {
      const exact = [c.title, ...c.sections.map((s) => [s.key, ...s.lines.map((l) => [l.text, ...l.cites])])]
      return { ...c, source_hash: sourceHash([JSON.stringify(exact)]) }
    })
}

const linesOf = (chapter: AudioChapter) => chapter.sections.flatMap((s) => s.lines)

/** Everything said in a chapter, in order: its title, its lines in the words for the ear, and the joins between. */
function scriptOf({ title, sections }: AudioChapter, spoken: string[]): AudioLine[] {
  const heading = (text: string): AudioLine => ({ text, cites: [], heading: true })
  const rest = [...spoken]
  return [
    heading(/[.!?]$/.test(title) ? title : `${title}.`),
    ...sections.flatMap((s) => [
      ...(JOINS[s.key] ? [heading(JOINS[s.key])] : []),
      ...s.lines.map(({ cites }) => ({ text: rest.shift()!, cites })),
    ]),
  ]
}

/**
 * AT_ONCE at a time. After a failure nothing more is started, but what is under way finishes: it is paid for, so a run
 * that carries on should have it.
 */
async function eachAtOnce<T>(items: T[], work: (item: T, i: number) => Promise<void>): Promise<void> {
  const failures: unknown[] = []
  let next = 0
  const worker = async () => {
    while (next < items.length && !failures.length) {
      const i = next++
      await work(items[i], i).catch((err) => failures.push(err))
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  if (failures.length) {
    throw addCost(
      failures[0],
      failures.slice(1).reduce((usd: number, err) => usd + costOfError(err), 0),
    )
  }
}

async function loadReport(supabase: SupabaseClient, businessId: string, courseId: string) {
  const { data, error } = await supabase
    .from("study_outputs")
    .select("content, generated_at")
    .eq("business_id", businessId)
    .eq("course_id", courseId)
    .eq("kind", "report")
  if (error) throw new Error(`[study] could not read the report: ${error.message}`)
  return data?.[0] as { content: ReportContent | null; generated_at: string | null } | undefined
}

async function remove(path: string): Promise<void> {
  try {
    await studyBucket().file(path).delete({ ignoreNotFound: true })
  } catch (err) {
    console.error("[study] could not remove an audio file", path, err)
  }
}

/** Everything the course's audio runs left behind, except the file in use: pieces, the audio before, a lost run's. */
async function removeAllBut(folder: string, inUse: string): Promise<void> {
  try {
    const [files] = await studyBucket().getFiles({ prefix: folder })
    await Promise.all(files.filter((f) => f.name !== inUse).map((f) => remove(f.name)))
  } catch (err) {
    console.error("[study] could not tidy the audio folder", folder, err)
  }
}

export function generateAudio(supabase: SupabaseClient, run: StudyRun, limitMs?: number): Promise<WriteUpOutcome> {
  const { businessId, outputId, runToken } = run
  const compose: Output<AudioContent, AudioDraft>["compose"] = async ({
    courseId,
    earlier,
    signal,
    spend,
    saveDraft,
  }) => {
    const report = await loadReport(supabase, businessId, courseId)
    const chapters = audioChapters(report?.content ?? null)
    if (!chapters.length) throw new StudyReadError(REPORT_FIRST)
    const passages = new Map((await loadPassages(supabase, { businessId, courseId })).map((p) => [p.id, p]))
    const folder = `study/${businessId}/${courseId}/audio/`

    // What an earlier run made from exactly the same words is kept.
    const rewritten = new Map<string, { lines: string[]; fallback_lines: number }>()
    const spoken = new Map<string, SpokenPiece>()
    for (const { source_hash, lines, fallback_lines, pieces } of earlier?.chapters ?? []) {
      rewritten.set(source_hash, { lines, fallback_lines })
      for (const piece of pieces) {
        const [there] = await studyBucket().file(piece.path).exists()
        if (there) spoken.set(piece.hash, piece)
      }
    }
    const piecesOf = (c: AudioChapter): (Piece & { hash: string })[] =>
      cutPieces(scriptOf(c, rewritten.get(c.source_hash)!.lines).map((l) => l.text)).map((p) => ({
        ...p,
        hash: pieceHash(p.text),
      }))

    // One save after another, each of everything there is by then.
    let saving = Promise.resolve()
    const save = () => {
      const now = () =>
        saveDraft(
          {
            chapters: chapters.flatMap((c) => {
              const script = rewritten.get(c.source_hash)
              if (!script) return []
              const pieces = piecesOf(c).flatMap((p) => spoken.get(p.hash) ?? [])
              return [{ source_hash: c.source_hash, ...script, pieces }]
            }),
          },
          0,
        )
      return (saving = saving.catch(() => {}).then(now))
    }

    // Every script first: a script that cannot be made stops the run before any speech is paid for.
    await eachAtOnce(chapters, async (c, i) => {
      if (rewritten.has(c.source_hash)) return
      const out = await toSpokenLines(linesOf(c), passages, signal)
      spend(out.costUsd)
      console.log(
        `[study] audio ${outputId}, chapter ${i + 1} of ${chapters.length}: ${out.lines.length} lines, ${out.fallbacks} kept the report's words`,
      )
      rewritten.set(c.source_hash, { lines: out.lines, fallback_lines: out.fallbacks })
      await save()
    })

    return withWorkDir(async (dir) => {
      const local = (hash: string) => join(dir, `${hash}.flac`)
      const pieces = [...new Map(chapters.flatMap(piecesOf).map((p) => [p.hash, p])).values()]
      await eachAtOnce(pieces, async (piece, i) => {
        const { hash, words } = piece
        const before = spoken.get(hash)
        if (before) {
          const [bytes] = await studyBucket().file(before.path).download()
          await writeFile(local(hash), bytes)
          return
        }
        const { seconds, costUsd } = await speakPiece(piece, local(hash), signal)
        spend(costUsd, VOICE.model)
        console.log(
          `[study] audio ${outputId}, piece ${i + 1} of ${pieces.length}: ${words} words, ${seconds.toFixed(1)} s, $${costUsd.toFixed(5)}`,
        )
        const path = `${folder}pieces/${runToken}-${hash.slice(0, 16)}.flac`
        await studyBucket()
          .file(path)
          .save(await readFile(local(hash)), { contentType: "audio/flac", resumable: false })
        spoken.set(hash, { hash, path, seconds, words })
        try {
          await save()
        } catch (err) {
          // The row is another run's now, or its course is deleted: nothing will ever look for this file.
          if (err instanceof Replaced) await remove(path)
          throw err
        }
      })

      let seconds = 0
      const timed = chapters.map((c) => {
        const start_seconds = seconds
        for (const p of piecesOf(c)) seconds += spoken.get(p.hash)!.seconds
        return { title: c.title, start_seconds, lines: scriptOf(c, rewritten.get(c.source_hash)!.lines) }
      })

      const mp3 = join(dir, "audio.mp3")
      await joinSpeech(
        chapters.flatMap(piecesOf).map((p) => local(p.hash)),
        mp3,
        signal,
      )
      const whole = (await probeVideo(mp3, { signal })).seconds ?? 0
      // Never a file with a gap, or with chapters that point at the wrong place.
      if (Math.abs(whole - seconds) > 1) {
        throw new Error(`[study] the joined audio is ${whole} s, its pieces ${seconds} s`)
      }
      const audio_path = `${folder}${runToken}.mp3`
      await studyBucket()
        .file(audio_path)
        .save(await readFile(mp3), { contentType: "audio/mpeg", resumable: false })
      return {
        content: {
          audio_path,
          seconds,
          report_generated_at: report!.generated_at,
          chapters: timed,
          fallback_lines: chapters.reduce((n, c) => n + rewritten.get(c.source_hash)!.fallback_lines, 0),
        },
        dropped: 0,
        settled: (saved) => (saved ? removeAllBut(folder, audio_path) : remove(audio_path)),
      }
    })
  }
  return runOutput(supabase, run, { kind: "audio", failed: AUDIO_FAILED, compose }, limitMs)
}
