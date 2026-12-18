// functions/src/study/generate-overview.ts — writes a course's overview: each module in turn, then the course as a
// whole. How a run starts, saves and ends is in run-write-up.ts.
import type { SupabaseClient } from "@supabase/supabase-js"
import { linesIn, runWriteUp, type StudyRun, type WriteUp, type WriteUpOutcome } from "./run-write-up.js"
import type { Section, SectionSpec } from "./write-cited.js"

export {
  NOTHING_BACKED_UP,
  NOTHING_READ,
  sourceHash,
  WRITING_TOOK_TOO_LONG as OVERVIEW_TOOK_TOO_LONG,
} from "./run-write-up.js"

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

/** Sonnet 5.5's thinking counts against this as well as the lines. */
export const MAX_TOKENS = 12_000

export const OVERVIEW_FAILED = "Something went wrong writing this overview. Press Try again."

export const MODULE_INSTRUCTION =
  "Write a short overview of one part of a course, for a coach who wants to know what it teaches before working through it. The passages are everything that part contains, in reading order."
/** The sums of these lists' limits are MODULE_LINES and COURSE_LINES in lib/study/overview-plan.ts. */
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
export const COURSE_SECTIONS: SectionSpec[] = [
  { key: "key_ideas", about: "The main ideas of the whole course, the most important first. Up to 12 lines." },
  {
    key: "rules_of_thumb",
    about: "The practical rules from the passages that a coach would use most often. Up to 8 lines.",
  },
]

const droppedIn = (c: OverviewContent) => c.modules.reduce((n, m) => n + m.dropped, c.course?.dropped ?? 0)

const overview: WriteUp<OverviewContent> = {
  kind: "overview",
  failed: OVERVIEW_FAILED,
  async compose({ earlier, passages, modules: parts, unread_files, write, saveDraft }) {
    // What an earlier run already wrote from exactly these passages is kept, under the module's current name.
    const done = new Map<string | null, OverviewModule>()
    for (const { module_id, title, source_hash } of parts) {
      const kept = earlier?.modules.find((m) => m.module_id === module_id && m.source_hash === source_hash)
      if (kept) done.set(module_id, { ...kept, title })
    }
    const soFar = (): OverviewContent => ({
      modules: parts.flatMap((p) => done.get(p.module_id) ?? []),
      course: null,
      unread_files,
    })

    for (const { passages: own, module_id, title, source_hash } of parts) {
      if (done.has(module_id)) continue
      const part = await write(`module ${module_id ?? "none"}`, {
        passages: own,
        instruction: MODULE_INSTRUCTION,
        sections: MODULE_SECTIONS,
        maxTokens: MAX_TOKENS,
      })
      done.set(module_id, { module_id, title, source_hash, ...part })
      const draft = soFar()
      await saveDraft(draft, droppedIn(draft))
    }

    const content = soFar()
    const withLines = content.modules.filter((m) => linesIn(m).length > 0)
    if (!withLines.length) return null
    if (withLines.length > 1) {
      const cited = new Set(withLines.flatMap(linesIn).flatMap((l) => l.cites))
      content.course = await write("whole course", {
        passages: passages.filter((p) => cited.has(p.id)),
        instruction: COURSE_INSTRUCTION,
        sections: COURSE_SECTIONS,
        maxTokens: MAX_TOKENS,
      })
    }
    return { content, dropped: droppedIn(content) }
  },
}

export const generateOverview = (supabase: SupabaseClient, run: StudyRun, limitMs?: number): Promise<WriteUpOutcome> =>
  runWriteUp(supabase, run, overview, limitMs)
