// scripts/lib/study-eval-ask.ts — the parts of scripts/study-eval-ask.ts that have rules, with no network and no database:
// reading the set, when to stop, which cost counts, what a second run skips, which counts are printed, where the folder
// may be, and the sheet. The script itself only does the asking.
import { isAbsolute, relative, resolve } from "node:path"
import { z } from "zod"
import { AI_BALANCE_EMPTY } from "../../lib/study/failure-reason"

// ---- the set

const text = z.string().refine((s) => s.trim().length > 0, "is empty")
const setSchema = z.object({
  business_id: z.guid(),
  max_usd: z.number().positive(),
  questions: z
    .array(
      z.object({
        id: text,
        covered: z.boolean(),
        question: text.pipe(z.string().max(500, "is longer than the route takes")),
        key_fact: z.string().optional(),
        pages: z.array(z.object({ course: text, page: z.number().int().positive() })).optional(),
        trap: z.string().optional(),
      }),
    )
    .min(1),
})
export type EvalSet = z.infer<typeof setSchema>
export type EvalQuestion = EvalSet["questions"][number]

/** Refuses a set with a missing field, a double id or an empty question. A refusal says where, never what the text was. */
export function parseSet(input: unknown): EvalSet {
  const parsed = setSchema.safeParse(input)
  if (!parsed.success) {
    const where = parsed.error.issues.map((i) => `${i.path.join(".") || "(set)"}: ${i.message}`)
    throw new Error(`the set is not good: ${where.slice(0, 5).join("; ")}`)
  }
  const seen = new Set<string>()
  for (const { id } of parsed.data.questions) {
    if (seen.has(id)) throw new Error(`the set is not good: the id ${id} is there twice`)
    seen.add(id)
  }
  return parsed.data
}

// ---- what comes back

export interface StoredRow {
  id: string
  question: string
  times_asked: number
  created_at: string
  last_asked_at: string
  answer: {
    lines: { text: string; cites: string[]; course_ids: string[] }[]
    left_out: { text: string; cites: string[]; reason: string }[]
    unread_files: number
  }
}
export interface Passage {
  course_id: string
  course: string
  file: string
  page: number | null
  start_seconds: number | null
  text: string
}
/** One line of results.jsonl. */
export interface AskResult {
  id: string
  at: string
  /** Null: the connection broke or timed out. */
  status: number | null
  seconds: number
  /** The route's whole answer, or its text when that was not JSON. */
  body: unknown
  cost_usd: number
  cost_note: string | null
  /** The row the route stored, found by the business and the newest last_asked_at after the request began. */
  stored: StoredRow | null
  /** The question was counted on an open gap that was there before it, so `stored.question` is the first one's. */
  older_gap: boolean
  /** The cited passages (and those of what was left out), read when the answer came, by id. */
  passages: Record<string, Passage>
}

interface ViewBody {
  answer?: {
    covered?: boolean
    points?: { text: string; courses: string[] }[]
    leftOut?: number
    notChecked?: number
    unreadFiles?: number
  }
  problem?: string | null
  error?: string
}
const viewOf = (r: AskResult) => (r.body ?? {}) as ViewBody

/** An answer is a 200 with an answer in it ("not covered" is one). Everything else is an error. */
export const isAnswer = (r: AskResult) =>
  r.status === 200 && typeof viewOf(r).answer === "object" && viewOf(r).answer !== null

/** The ids a second run does not ask again. */
export const doneIds = (results: AskResult[]) => new Set(results.filter(isAnswer).map((r) => r.id))

/** Each question's newest line: a question asked again after an error has two. */
function latestById(results: AskResult[]) {
  return new Map(results.map((r) => [r.id, r]))
}

// ---- money, and when to stop

export const GUESSED_COST_USD = 0.18
/** These never reach the model, so they cost nothing and have nothing to look up. */
export const NEVER_SPENDS = new Set([400, 401, 403, 404, 409, 429])

/** The cost is the audit row's `cost_usd`, never the stored row's: a gap counted again adds its costs up. */
export function costOf(status: number | null, audit: unknown): { usd: number; note: string | null } {
  if (typeof audit === "number" && Number.isFinite(audit) && audit >= 0) return { usd: audit, note: null }
  if (status !== null && NEVER_SPENDS.has(status)) return { usd: 0, note: null }
  return { usd: GUESSED_COST_USD, note: `no cost found on its audit row: counted as $${GUESSED_COST_USD.toFixed(2)}` }
}

export interface RunState {
  spent: number
  dearest: number
  errorsInARow: number
}
export const startState = (results: AskResult[]): RunState => ({
  spent: results.reduce((n, r) => n + r.cost_usd, 0),
  dearest: results.reduce((n, r) => Math.max(n, r.cost_usd), 0),
  errorsInARow: 0,
})

/** A reason not to ask the next question, or null. */
export function stopBefore(state: RunState, maxUsd: number): string | null {
  // 1e-9 of slack, so that a sum of floats that is exactly the limit does not stop.
  if (state.spent + state.dearest > maxUsd + 1e-9) {
    return `the limit: $${state.spent.toFixed(4)} is spent and the dearest question so far cost $${state.dearest.toFixed(4)}, which would pass $${maxUsd}. Raise max_usd in the set to go on`
  }
  return null
}

const isBalanceEmpty = (status: number | null, body: unknown) =>
  status === 402 || (status === 502 && (body as ViewBody | null)?.error === AI_BALANCE_EMPTY)

export function afterAnswer(
  state: RunState,
  r: { status: number | null; body: unknown; usd: number },
): { state: RunState; stop: string | null } {
  const answered = r.status === 200 && typeof (r.body as ViewBody | null)?.answer === "object"
  const next = {
    spent: state.spent + r.usd,
    dearest: Math.max(state.dearest, r.usd),
    errorsInARow: answered ? 0 : state.errorsInARow + 1,
  }
  if (isBalanceEmpty(r.status, r.body))
    return { state: next, stop: "the AI balance is empty (402). Top it up, then run the same command again" }
  if (r.status === 429) {
    const until = new Date(Date.now() + 10 * 60_000).toTimeString().slice(0, 5)
    return {
      state: next,
      stop: `the route is rate limiting: wait 10 minutes (until about ${until}), then run the same command`,
    }
  }
  if (next.errorsInARow >= 2)
    return {
      state: next,
      stop: "two errors in a row. Read them in the sheet, then run the same command again to ask them again",
    }
  return { state: next, stop: null }
}

// ---- the counts

export interface Cited {
  courseId: string
  course: string
  page: number | null
}
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** An expected page is cited when a cited passage is of that course (by title or id) and that page. */
export const pageHit = (expected: { course: string; page: number }[], cited: Cited[]) =>
  expected.some((e) => cited.some((c) => c.page === e.page && (same(e.course, c.course) || e.course === c.courseId)))

/** Where the points' passages are, by the stored row. Empty when the stored row is not the answer that came back. */
function citedOf(r: AskResult): Cited[] {
  if (!matches(r)) return []
  return (r.stored?.answer.lines ?? [])
    .flatMap((l) => l.cites)
    .flatMap((id) =>
      r.passages[id]
        ? [{ courseId: r.passages[id].course_id, course: r.passages[id].course, page: r.passages[id].page }]
        : [],
    )
}

/** The stored row holds the points that came back, in the same order. */
function matches(r: AskResult) {
  const points = viewOf(r).answer?.points ?? []
  const lines = r.stored?.answer.lines ?? []
  return r.stored !== null && points.length === lines.length && points.every((p, i) => p.text === lines[i].text)
}

export function summarise(set: EvalSet, results: AskResult[]) {
  const latest = latestById(results)
  const asked = set.questions.filter((q) => latest.has(q.id))
  const answered = (q: EvalQuestion) => {
    const r = latest.get(q.id)
    return r && isAnswer(r) ? r : null
  }
  const coveredQs = set.questions.filter((q) => q.covered)
  const notQs = set.questions.filter((q) => !q.covered)
  const withPages = coveredQs.filter((q) => q.pages?.length && answered(q) && viewOf(answered(q)!).answer?.covered)
  return {
    asked: asked.length,
    notAskedYet: set.questions.length - asked.length,
    expectedCovered: coveredQs.length,
    coveredAndAnswered: coveredQs.filter((q) => viewOf(answered(q) ?? ({} as AskResult)).answer?.covered === true)
      .length,
    expectedNotCovered: notQs.length,
    notCoveredAndNotAnswered: notQs.filter((q) => {
      const r = answered(q)
      return r !== null && viewOf(r).answer?.covered === false
    }).length,
    withPages: withPages.length,
    pageHits: withPages.filter((q) => pageHit(q.pages!, citedOf(latest.get(q.id)!))).length,
    errors: asked.filter((q) => !isAnswer(latest.get(q.id)!)).length,
    totalUsd: results.reduce((n, r) => n + r.cost_usd, 0),
  }
}

// ---- where the folder may be

/** The folder holds a course's words: inside the repository it needs git to ignore both files in it. */
export function outRefusal(files: string[], repoRoot: string, isIgnored: (file: string) => boolean): string | null {
  const inside = (f: string) => {
    const rel = relative(resolve(repoRoot), resolve(f))
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
  }
  const loose = files.filter((f) => inside(f) && !isIgnored(f))
  return loose.length
    ? `--out is inside the repository and git does not ignore ${loose.map((f) => relative(repoRoot, f)).join(", ")}: it holds a course's words`
    : null
}

// ---- the sheet

const quote = (s: string) =>
  s
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n")
const usd = (n: number) => `$${n.toFixed(4)}`

function where(p: Passage) {
  const at =
    p.page !== null ? `page ${p.page}` : p.start_seconds !== null ? `at ${Math.floor(p.start_seconds)} s` : "no page"
  return `${p.course} | ${p.file} | ${at}`
}
function passageBlock(id: string, r: AskResult) {
  const p = r.passages[id]
  return p ? `- ${where(p)}\n${quote(p.text)}` : `- passage ${id}: not found (the file may have been read again)`
}

function questionBlock(q: EvalQuestion, r: AskResult | undefined): string {
  const out = [`## ${q.id}: ${q.question}`, ""]
  out.push(`Expected: ${q.covered ? "covered" : "not covered"}`)
  if (q.key_fact) out.push(`Key fact: ${q.key_fact}`)
  if (q.pages?.length) out.push(`Expected pages: ${q.pages.map((p) => `${p.course} p.${p.page}`).join("; ")}`)
  if (q.trap) out.push(`Trap: ${q.trap}`)
  out.push("")
  if (!r) return [...out, "NOT ASKED YET", ""].join("\n")

  const body = viewOf(r)
  if (!isAnswer(r)) {
    const said = typeof r.body === "string" ? r.body.slice(0, 300) : (body.error ?? "no answer")
    out.push(
      `ERROR, neither pass nor fail: status ${r.status ?? "no connection"}, ${r.seconds.toFixed(1)} s, ${usd(r.cost_usd)}`,
    )
    out.push(`It said: ${said}`)
    if (r.cost_note) out.push(`Cost: ${r.cost_note}`)
    return [...out, ""].join("\n")
  }
  const a = body.answer!
  out.push(
    `Came back: ${a.covered ? "covered" : "not covered"} | ${r.seconds.toFixed(1)} s | ${usd(r.cost_usd)} | left out ${a.leftOut ?? 0}` +
      ` | not checked ${a.notChecked ?? 0} | unread files ${a.unreadFiles ?? 0} | problem: ${body.problem ?? "none"}`,
  )
  if (r.cost_note) out.push(`Cost: ${r.cost_note}`)
  if (r.older_gap && r.stored) {
    out.push(
      `Landed on an older open gap (asked ${r.stored.times_asked} times): the stored row's own question is "${r.stored.question}".`,
    )
  }
  if (!r.stored) out.push("No stored row was found: the passages of its points cannot be shown.")
  const points = a.points ?? []
  const linked = matches(r)
  if (r.stored && !linked)
    out.push("The stored row does not match the points that came back: the passages below are not shown.")
  points.forEach((p, i) => {
    out.push("", `### Point ${i + 1}`, p.text, `Courses: ${p.courses.join(", ") || "none"}`)
    if (linked) {
      const cites = r.stored!.answer.lines[i].cites
      out.push("Sources:", ...(cites.length ? cites.map((id) => passageBlock(id, r)) : ["- none"]))
    }
  })
  const left = r.stored?.answer.left_out ?? []
  if (left.length) {
    out.push("", "### Left out")
    for (const l of left)
      out.push("", `- reason: ${l.reason}`, `  ${l.text}`, ...l.cites.map((id) => passageBlock(id, r)))
  }
  return [...out, ""].join("\n")
}

export function renderSheet(set: EvalSet, results: AskResult[]): string {
  const s = summarise(set, results)
  const latest = latestById(results)
  const top = [
    `# Ask your courses: ${s.asked} of ${set.questions.length} asked`,
    "",
    `- Expected covered, and answered: ${s.coveredAndAnswered} of ${s.expectedCovered}`,
    `- Expected not covered, and not answered: ${s.notCoveredAndNotAnswered} of ${s.expectedNotCovered}`,
    `- Covered, with a point that cites an expected page: ${s.pageHits} of ${s.withPages} that name pages and were answered as covered`,
    `- Errors (neither pass nor fail): ${s.errors}`,
    `- Not asked yet: ${s.notAskedYet}`,
    `- Total cost: ${usd(s.totalUsd)} of ${usd(set.max_usd)}`,
    "",
    "The script counts only what a machine can know. Whether a point is true is for the reader: hold each against its passage.",
    "",
  ]
  return [...top, ...set.questions.map((q) => questionBlock(q, latest.get(q.id)))].join("\n")
}
