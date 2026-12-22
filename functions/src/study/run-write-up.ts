// functions/src/study/run-write-up.ts — one run of one study_outputs row: the claim, the time limit, the saves and how it
// ends (runOutput). What is made is up to its kind: an overview or a report is written from the course's passages through
// runWriteUp (generate-overview.ts, generate-report.ts); the audio is made from the finished report (generate-audio.ts);
// a topic's page is written from all the courses (generate-topic.ts).
// One study_outputs row holds it all (migration 00307): `draft` is saved after every part, so a run
// that stops is carried on and not paid for twice; `content` changes only when the whole run is done.
import { createHash } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import { costOfError } from "./ask-model.js"
import { studyFailureReason, StudyReadError } from "./failure-reason.js"
import { loadPassages, type LoadedPassage } from "./load-passages.js"
import { writeCitedLines, type Section, type SectionSpec, type SourcePassage } from "./write-cited.js"

export type WriteUpKind = "overview" | "report" | "audio" | "topic"
export type WriteUpOutcome = "ready" | "failed" | "skipped"

/** Which row to write, and the run's own key. */
export interface StudyRun {
  businessId: string
  outputId: string
  runToken: string
}

/** Inside the task's 30 minutes, with room to record how it ended. */
export const WRITING_LIMIT_MS = 25 * 60_000

/**
 * A file or write-up queued or uploading this long ago that never started is dead: the queue lost it, or the upload
 * stopped. Defined here, not in reap-stale.ts (which imports this file and re-exports it), to keep the imports one way.
 */
export const STUDY_NEVER_STARTED_MS = 6 * 60 * 60_000
export const WRITING_TOOK_TOO_LONG = "This took too long. Press Try again to carry on."
export const NOTHING_BACKED_UP =
  "Nothing could be written that your files back up. Add more files about this, or press Try again."

/** The same sentence as the generate route's, for files deleted or being read again by the time the task starts. */
export const NOTHING_READ = "None of this course's files have been read yet. Press Read files first."

/** TWIN of sourceHash in lib/study/overview-plan.ts: the cost shown for Try again must agree on what is left. */
export const sourceHash = (passageIds: string[]) => createHash("sha256").update(passageIds.join("\n")).digest("hex")

export const linesIn = (part: { sections: Section[] }) => part.sections.flatMap((s) => s.lines)
const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)

export interface ModulePart {
  /** Null for the files in no module. */
  module_id: string | null
  title: string
  source_hash: string
  passages: LoadedPassage[]
}

/** Passages arrive in reading order, modules in order and "in no module" last; a Map keeps that order. */
function byModule(passages: LoadedPassage[]): ModulePart[] {
  const groups = new Map<string | null, LoadedPassage[]>()
  for (const p of passages) groups.set(p.module_id, [...(groups.get(p.module_id) ?? []), p])
  return [...groups].map(([module_id, own]) => ({
    module_id,
    title: own[0].module_title ?? "Other files",
    source_hash: sourceHash(own.map((p) => p.id)),
    passages: own,
  }))
}

/** One model call and its check. `name` is for the log, so no words of the course in it. */
type Write = (
  name: string,
  from: { passages: SourcePassage[]; instruction: string; sections: SectionSpec[]; maxTokens: number },
) => Promise<{ sections: Section[]; dropped: number }>

/** What a write-up is given to work with. */
export interface WriteUpRun<C> {
  /** What an earlier run saved, for this one to carry on from. */
  earlier: C | null
  passages: LoadedPassage[]
  modules: ModulePart[]
  unread_files: number
  write: Write
  saveDraft: (draft: C, dropped: number) => Promise<void>
}

export interface WriteUp<C> {
  kind: WriteUpKind
  /** Shown when a run fails for a reason that has no plain words of its own. */
  failed: string
  /** The finished write-up, or null when not one line survived. */
  compose: (run: WriteUpRun<C>) => Promise<{ content: C; dropped: number } | null>
}

/** What any kind's run is given. `D` is what it keeps in draft. */
export interface OutputRun<D> {
  /** What it is made from: the topic for a topic's page, the course for every other kind (migration 00309). */
  subjectId: string
  /** What an earlier run saved, for this one to carry on from. */
  earlier: D | null
  /** Fires at the time limit. */
  signal: AbortSignal
  /** Adds money spent to the row's cost, saved with the next save. An error thrown may carry its own (addCost). */
  spend: (usd: number, model?: string) => void
  /** Saves must not overlap: an older draft could land last. */
  saveDraft: (draft: D, dropped: number) => Promise<void>
}

export interface Output<C, D> {
  kind: WriteUpKind
  /** Shown when a run fails for a reason that has no plain words of its own. */
  failed: string
  /**
   * What was made, or null when not one line survived. `settled` is told whether it was saved, or the run was replaced at
   * the last moment; it must not throw.
   */
  compose: (
    run: OutputRun<D>,
  ) => Promise<{ content: C; dropped: number; settled?: (saved: boolean) => Promise<void> } | null>
}

/** This run is no longer the row's run (replaced, or failed by the reaper): stop, and write nothing. */
export class Replaced extends Error {}

/**
 * The course's files still waiting to be read, so not in the write-up: "N files were not read yet". A failed or
 * unreadable file is not waiting, so it is not counted. Nor is an upload still "uploading" 6 hours after its row was
 * made (STUDY_NEVER_STARTED_MS): it stopped, and its row already says so. TWIN of isWaitingToBeRead in
 * lib/study/course-status.ts. The rows are read and counted here, not counted by the database: the age rule is one
 * place, and a course has a handful of files.
 */
async function countUnreadFiles(supabase: SupabaseClient, businessId: string, courseId: string): Promise<number> {
  const { data, error } = await supabase
    .from("study_files")
    .select("status, created_at")
    .eq("business_id", businessId)
    .eq("course_id", courseId)
    .in("status", ["uploading", "uploaded", "processing"])
  if (error) throw new Error(`[study] could not count unread files: ${error.message}`)
  const stoppedBefore = Date.now() - STUDY_NEVER_STARTED_MS
  return (data ?? []).filter((f) => f.status !== "uploading" || Date.parse(f.created_at) > stoppedBefore).length
}

export async function runOutput<C, D>(
  supabase: SupabaseClient,
  { businessId, outputId, runToken }: StudyRun,
  { kind, failed, compose }: Output<C, D>,
  limitMs = WRITING_LIMIT_MS,
): Promise<WriteUpOutcome> {
  // The claim: only a row still queued under this run's token moves, so a second delivery of the task stops here.
  const claim = await supabase
    .from("study_outputs")
    .update({ status: "generating" })
    .eq("business_id", businessId)
    .eq("id", outputId)
    .eq("kind", kind)
    .eq("status", "queued")
    .eq("run_token", runToken)
    .select("course_id, topic_id, draft, cost_usd")
  if (claim.error) throw new Error(`[study] could not start ${kind} ${outputId}: ${claim.error.message}`)
  const row = claim.data?.[0] as
    | { course_id: string | null; topic_id: string | null; draft: D | null; cost_usd: number }
    | undefined
  if (!row) {
    console.log(`[study] ${kind} ${outputId} already started by another run or replaced, skipping`)
    return "skipped"
  }

  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), limitMs)
  // A run that carries on adds to what the earlier one spent.
  let costUsd = Number(row.cost_usd)
  let savedUsd = costUsd
  let draft = row.draft
  let model: string | undefined

  async function save(patch: Record<string, unknown>): Promise<void> {
    const { data, error } = await supabase
      .from("study_outputs")
      .update({ ...patch, cost_usd: costUsd })
      .eq("business_id", businessId)
      .eq("id", outputId)
      .eq("status", "generating")
      .eq("run_token", runToken)
      .select("id")
    if (error) throw new Error(`[study] could not save ${kind} ${outputId}: ${error.message}`)
    if (data?.length) {
      savedUsd = costUsd
      return
    }
    console.log(`[study] ${kind} ${outputId} was replaced while being written; stopping ($${costUsd.toFixed(4)} spent)`)
    throw new Replaced()
  }

  try {
    const done = await compose({
      // The table's CHECK: a row has one of the two.
      subjectId: (row.topic_id ?? row.course_id)!,
      earlier: row.draft,
      signal: stop.signal,
      spend: (usd, by) => {
        costUsd += usd
        model = by ?? model
      },
      saveDraft: async (next, dropped) => {
        draft = next
        await save({ draft, dropped_lines: dropped, model })
      },
    })
    if (!done) {
      // The draft goes too: keeping it would make Try again "carry on" from nothing and fail at once, for ever.
      draft = null
      throw new StudyReadError(NOTHING_BACKED_UP)
    }
    try {
      await save({
        status: "ready",
        content: done.content,
        draft: null,
        error: null,
        dropped_lines: done.dropped,
        generated_at: new Date().toISOString(),
        // Nobody has read the new words yet (migration 00310).
        checked_at: null,
        checked_by: null,
      })
    } catch (err) {
      if (err instanceof Replaced) await done.settled?.(false)
      throw err
    }
    await done.settled?.(true)
    return "ready"
  } catch (err) {
    if (err instanceof Replaced) return "skipped"
    console.error(`[study] writing ${kind} ${outputId} failed`, err)
    costUsd += costOfError(err)
    const error = stop.signal.aborted ? WRITING_TOOK_TOO_LONG : studyFailureReason(err, failed)
    try {
      await save({ status: "failed", error, draft })
      return "failed"
    } catch (saveErr) {
      if (saveErr instanceof Replaced) return "skipped"
      // The reaper will fail the row, but this is the only place left that knows what was spent.
      const lost = (costUsd - savedUsd).toFixed(5)
      console.error(`[study] ${kind} ${outputId} could not be marked failed; $${lost} spent is not on its row`)
      throw saveErr
    }
  } finally {
    clearTimeout(timer)
  }
}

/** Every writing call of a run goes through this: it stops at the time limit, records what it cost and logs its counts. */
export function writer(
  kind: WriteUpKind,
  outputId: string,
  { signal, spend }: Pick<OutputRun<unknown>, "signal" | "spend">,
): Write {
  return async (name, from) => {
    signal.throwIfAborted()
    const out = await writeCitedLines({ ...from, signal })
    spend(out.costUsd, out.model)
    // Counts only: the words of a course never go in the log.
    const counts = Object.entries(out.dropped).map(([reason, n]) => `${reason} ${n}`)
    console.log(`[study] ${kind} ${outputId}, ${name}: kept ${linesIn(out).length}, left out: ${counts.join(", ")}`)
    return { sections: out.sections, dropped: sum(out.dropped) }
  }
}

/** A run of a kind that is written, line by line, from a course's passages. */
export function runWriteUp<C>(
  supabase: SupabaseClient,
  run: StudyRun,
  { kind, failed, compose }: WriteUp<C>,
  limitMs?: number,
): Promise<WriteUpOutcome> {
  const { businessId, outputId } = run
  const fromPassages: Output<C, C>["compose"] = async ({ subjectId: courseId, earlier, signal, spend, saveDraft }) => {
    const unread_files = await countUnreadFiles(supabase, businessId, courseId)
    const passages = await loadPassages(supabase, { businessId, courseId })
    if (!passages.length) throw new StudyReadError(NOTHING_READ)
    return compose({
      earlier,
      passages,
      modules: byModule(passages),
      unread_files,
      write: writer(kind, outputId, { signal, spend }),
      saveDraft,
    })
  }
  return runOutput(supabase, run, { kind, failed, compose: fromPassages }, limitMs)
}
