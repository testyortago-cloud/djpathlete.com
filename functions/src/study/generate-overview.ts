// functions/src/study/generate-overview.ts — writes a course's overview: each module in turn, then the course as a
// whole. The Cloud Tasks function (studyGenerateTask) and the dev-clone runner (scripts/study-generate-local.ts)
// both call this with their own Supabase client. One study_outputs row holds it all (migration 00307): `draft` is
// saved after every module, so a run that stops is carried on and not paid for twice; `content` changes only when
// the whole run is done.
import { createHash } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import { costOfError } from "./ask-model.js"
import { studyFailureReason, StudyReadError } from "./failure-reason.js"
import { loadPassages, type LoadedPassage } from "./load-passages.js"
import { writeCitedLines, type Section, type SectionSpec } from "./write-cited.js"

/** TWIN of the same types in lib/study/overview-plan.ts (functions/ cannot import lib/). */
export interface OverviewModule {
  /** Null for the files in no module. */
  module_id: string | null
  title: string
  source_hash: string
  sections: Section[]
  dropped: number
}
export interface OverviewContent {
  modules: OverviewModule[]
  course: { sections: Section[]; dropped: number } | null
  unread_files: number
}

export type OverviewOutcome = "ready" | "failed" | "skipped"

/** Inside the task's 30 minutes, with room to record how it ended. */
export const OVERVIEW_LIMIT_MS = 25 * 60_000
/** Sonnet 5.5's thinking counts against this as well as the lines. */
export const MAX_TOKENS = 12_000

export const OVERVIEW_TOOK_TOO_LONG = "This took too long. Press Try again to carry on."
export const OVERVIEW_FAILED = "Something went wrong writing this overview. Press Try again."
export const NOTHING_BACKED_UP = "Nothing could be written that your course files back up."

/** The same sentence as the generate route's, for files deleted or being read again by the time the task starts. */
export const NOTHING_READ = "None of this course's files have been read yet."

export const MODULE_INSTRUCTION =
  "Write a short overview of one part of a course, for a coach who wants to know what it teaches before working through it. The passages are everything that part contains, in reading order."
export const MODULE_SECTIONS: SectionSpec[] = [
  { key: "key_ideas", about: "The main ideas this part teaches, the most important first. Up to 12 lines." },
  {
    key: "tests_and_exercises",
    about:
      "What the passages say about the tests and exercises they name, such as how one is done, its dose or the result to aim for. One thing per line, and every line names its test or exercise. Up to 16 lines.",
  },
  {
    key: "rules_of_thumb",
    about:
      "Short practical rules the passages state, such as when to move on, hold back, stop or change something. Up to 8 lines.",
  },
]
const COURSE_INSTRUCTION =
  "Write a short overview of a whole course, for a coach who wants to know what it teaches before working through it. The passages are the most important ones from each part of the course, in reading order. Choose what matters most across the whole course, not one point from every part."
const COURSE_SECTIONS: SectionSpec[] = [
  { key: "key_ideas", about: "The main ideas of the whole course, the most important first. Up to 12 lines." },
  {
    key: "rules_of_thumb",
    about: "The practical rules from the passages that a coach would use most often. Up to 8 lines.",
  },
]

/** TWIN of sourceHash in lib/study/overview-plan.ts: the cost shown for Try again must agree on what is left. */
export const sourceHash = (passageIds: string[]) => createHash("sha256").update(passageIds.join("\n")).digest("hex")

const linesIn = (part: { sections: Section[] }) => part.sections.flatMap((s) => s.lines)
const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)

/** The course's files that are not ready, so are not in the write-up. */
async function countUnreadFiles(supabase: SupabaseClient, businessId: string, courseId: string): Promise<number> {
  const { count, error } = await supabase
    .from("study_files")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId)
    .eq("course_id", courseId)
    .neq("status", "ready")
  if (error) throw new Error(`[study] could not count unread files: ${error.message}`)
  return count ?? 0
}

export async function generateOverview(
  supabase: SupabaseClient,
  { businessId, outputId, runToken }: { businessId: string; outputId: string; runToken: string },
  limitMs = OVERVIEW_LIMIT_MS,
): Promise<OverviewOutcome> {
  // The claim: only a row still queued under this run's token moves, so a second delivery of the task stops here.
  const claim = await supabase
    .from("study_outputs")
    .update({ status: "generating" })
    .eq("business_id", businessId)
    .eq("id", outputId)
    .eq("kind", "overview")
    .eq("status", "queued")
    .eq("run_token", runToken)
    .select("course_id, draft, cost_usd")
  if (claim.error) throw new Error(`[study] could not start overview ${outputId}: ${claim.error.message}`)
  const row = claim.data?.[0] as { course_id: string; draft: OverviewContent | null; cost_usd: number } | undefined
  if (!row) {
    console.log(`[study] overview ${outputId} already started by another run or replaced, skipping`)
    return "skipped"
  }

  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), limitMs)
  // A run that carries on adds to what the earlier one spent.
  let costUsd = Number(row.cost_usd)
  let savedUsd = costUsd
  let draft = row.draft

  /** False when this run is no longer the row's run (replaced, or failed by the reaper): nothing was written. */
  async function save(patch: Record<string, unknown>): Promise<boolean> {
    const { data, error } = await supabase
      .from("study_outputs")
      .update({ ...patch, cost_usd: costUsd })
      .eq("business_id", businessId)
      .eq("id", outputId)
      .eq("status", "generating")
      .eq("run_token", runToken)
      .select("id")
    if (error) throw new Error(`[study] could not save overview ${outputId}: ${error.message}`)
    if (data?.length) {
      savedUsd = costUsd
      return true
    }
    console.log(
      `[study] overview ${outputId} was replaced while being written; stopping ($${costUsd.toFixed(4)} spent)`,
    )
    return false
  }

  async function write(name: string, passages: LoadedPassage[], instruction: string, sections: SectionSpec[]) {
    stop.signal.throwIfAborted()
    const out = await writeCitedLines({ passages, instruction, sections, maxTokens: MAX_TOKENS, signal: stop.signal })
    costUsd += out.costUsd
    // Counts only: the words of a course never go in the log.
    const counts = Object.entries(out.dropped).map(([reason, n]) => `${reason} ${n}`)
    console.log(`[study] overview ${outputId}, ${name}: kept ${linesIn(out).length}, left out: ${counts.join(", ")}`)
    return { part: { sections: out.sections, dropped: sum(out.dropped) }, model: out.model }
  }

  try {
    const unread_files = await countUnreadFiles(supabase, businessId, row.course_id)
    const passages = await loadPassages(supabase, { businessId, courseId: row.course_id })
    if (!passages.length) throw new StudyReadError(NOTHING_READ)
    // Passages arrive in reading order, modules in order and "in no module" last; a Map keeps that order.
    const groups = new Map<string | null, LoadedPassage[]>()
    for (const p of passages) groups.set(p.module_id, [...(groups.get(p.module_id) ?? []), p])
    const parts = [...groups].map(([module_id, own]) => ({
      module_id,
      title: own[0].module_title ?? "Other files",
      source_hash: sourceHash(own.map((p) => p.id)),
      passages: own,
    }))

    // What an earlier run already wrote from exactly these passages is kept, under the module's current name.
    const done = new Map<string | null, OverviewModule>()
    for (const { module_id, title, source_hash } of parts) {
      const earlier = row.draft?.modules.find((m) => m.module_id === module_id && m.source_hash === source_hash)
      if (earlier) done.set(module_id, { ...earlier, title })
    }
    const soFar = (): OverviewContent => ({
      modules: parts.flatMap((p) => done.get(p.module_id) ?? []),
      course: null,
      unread_files,
    })
    const droppedIn = (c: OverviewContent) =>
      c.modules.reduce((n, m) => n + m.dropped, 0) + (c.course ? c.course.dropped : 0)

    for (const { passages: own, module_id, title, source_hash } of parts) {
      if (done.has(module_id)) continue
      const { part, model } = await write(`module ${module_id ?? "none"}`, own, MODULE_INSTRUCTION, MODULE_SECTIONS)
      done.set(module_id, { module_id, title, source_hash, ...part })
      draft = soFar()
      if (!(await save({ draft, dropped_lines: droppedIn(draft), model }))) return "skipped"
    }

    const content = soFar()
    const withLines = content.modules.filter((m) => linesIn(m).length > 0)
    if (!withLines.length) {
      // The draft goes too: keeping it would make Try again "carry on" from nothing and fail at once, for ever.
      draft = null
      throw new StudyReadError(NOTHING_BACKED_UP)
    }
    if (withLines.length > 1) {
      const cited = new Set(withLines.flatMap(linesIn).flatMap((l) => l.cites))
      const { part } = await write(
        "whole course",
        passages.filter((p) => cited.has(p.id)),
        COURSE_INSTRUCTION,
        COURSE_SECTIONS,
      )
      content.course = part
    }
    const finished = await save({
      status: "ready",
      content,
      draft: null,
      error: null,
      dropped_lines: droppedIn(content),
      generated_at: new Date().toISOString(),
    })
    return finished ? "ready" : "skipped"
  } catch (err) {
    console.error(`[study] writing overview ${outputId} failed`, err)
    costUsd += costOfError(err)
    const error = stop.signal.aborted ? OVERVIEW_TOOK_TOO_LONG : studyFailureReason(err, OVERVIEW_FAILED)
    try {
      return (await save({ status: "failed", error, draft })) ? "failed" : "skipped"
    } catch (saveErr) {
      // The reaper will fail the row, but this is the only place left that knows what was spent.
      const lost = (costUsd - savedUsd).toFixed(5)
      console.error(`[study] overview ${outputId} could not be marked failed; $${lost} spent is not on its row`)
      throw saveErr
    }
  } finally {
    clearTimeout(timer)
  }
}
