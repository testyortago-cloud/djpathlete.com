// scripts/lib/study-eval-ask.ts — the parts of scripts/study-eval-ask.ts that have rules, with no network and no database:
// reading the set, when to stop, which cost counts, what a second run skips, which counts are printed, where the folder
// may be, and the sheet. The script itself only does the asking.
import { isAbsolute, relative, resolve } from "node:path"
import { parseArgs } from "node:util"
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
  /** The database's own newest times before the request: where a second run looks for its rows. */
  marks?: Marks
  /** True on the line written the moment the route answered, before the cost, the row and the passages were read. */
  pending?: boolean
  /** What could not be read, in words for the sheet. */
  notes?: string[]
  /** The request never left: the connection was refused. */
  not_sent?: boolean
}
export interface Marks {
  question: string | null
  audit: string | null
}

interface ViewBody {
  answer?: {
    question?: string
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

/**
 * A later line with the same id and the same `at` replaces the earlier one: a line is written when the route answers
 * and again when its details are read, and nothing in the file is ever rewritten. So no cost and no count is taken twice.
 */
export function collapse(lines: AskResult[]): AskResult[] {
  const place = new Map<string, number>()
  const out: AskResult[] = []
  for (const line of lines) {
    const key = `${line.id}\n${line.at}`
    const at = place.get(key)
    if (at === undefined) {
      place.set(key, out.length)
      out.push(line)
    } else out[at] = line
  }
  return out
}

/** The ids a second run does not ask again. A line that is still pending counts: the question was asked and answered. */
export const doneIds = (results: AskResult[]) =>
  new Set(
    collapse(results)
      .filter(isAnswer)
      .map((r) => r.id),
  )

/** The lines whose details were never read, e.g. the process stopped between the two writes. */
export const pendingLines = (results: AskResult[]) => collapse(results).filter((r) => r.pending)

/** Each question's newest line: a question asked again after an error has two. */
function latestById(results: AskResult[]) {
  return new Map(collapse(results).map((r) => [r.id, r]))
}

// ---- money, and when to stop

export const GUESSED_COST_USD = 0.18
/** These never reach the model, so they cost nothing and have nothing to look up. */
export const NEVER_SPENDS = new Set([400, 401, 403, 404, 409, 429])

/** False for what never reached the model: no cost to look up. A refused connection sent nothing. */
export const mayHaveSpent = (status: number | null, notSent = false) =>
  !notSent && (status === null || !NEVER_SPENDS.has(status))

/** The cost is the audit row's `cost_usd`, never the stored row's: a gap counted again adds its costs up. */
export function costOf(status: number | null, audit: unknown, notSent = false): { usd: number; note: string | null } {
  if (typeof audit === "number" && Number.isFinite(audit) && audit >= 0) return { usd: audit, note: null }
  if (!mayHaveSpent(status, notSent)) return { usd: 0, note: null }
  return { usd: GUESSED_COST_USD, note: `no cost found on its audit row: counted as $${GUESSED_COST_USD.toFixed(2)}` }
}

export interface RunState {
  spent: number
  dearest: number
  errorsInARow: number
}
export const startState = (results: AskResult[]): RunState => ({
  spent: collapse(results).reduce((n, r) => n + r.cost_usd, 0),
  dearest: collapse(results).reduce((n, r) => Math.max(n, r.cost_usd), 0),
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
  if (!fits(r)) return []
  return (r.stored?.answer.lines ?? [])
    .flatMap((l) => l.cites)
    .flatMap((id) =>
      r.passages[id]
        ? [{ courseId: r.passages[id].course_id, course: r.passages[id].course, page: r.passages[id].page }]
        : [],
    )
}

/**
 * The stored row is the one of this answer: the same points in the same order, the same numbers left out, not checked
 * and unread, and the same question, unless it was counted on an older gap, whose question is the first one's.
 */
function fits(r: AskResult) {
  const a = viewOf(r).answer
  const stored = r.stored
  if (!stored || !a) return false
  const points = a.points ?? []
  const { lines, left_out, unread_files } = stored.answer
  if (points.length !== lines.length || !points.every((p, i) => p.text === lines[i].text)) return false
  const kept = new Set(lines.map((l) => l.text))
  const leftOut = left_out.filter((l) => l.reason !== "not_checked" && !kept.has(l.text)).length
  const notChecked = left_out.filter((l) => l.reason === "not_checked").length
  if (leftOut !== (a.leftOut ?? 0) || notChecked !== (a.notChecked ?? 0) || unread_files !== (a.unreadFiles ?? 0)) {
    return false
  }
  return r.older_gap || stored.question === a.question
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
    totalUsd: collapse(results).reduce((n, r) => n + r.cost_usd, 0),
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

/** In a fenced block, so that a line that starts with ">" or "-" keeps its sign. The fence is longer than any run of backticks inside. */
const fence = (s: string) => {
  const longest = Math.max(0, ...[...s.matchAll(/`+/g)].map((m) => m[0].length))
  const f = "`".repeat(Math.max(3, longest + 1))
  return `${f}\n${s}\n${f}`
}
const usd = (n: number) => `$${n.toFixed(4)}`

function where(p: Passage) {
  const at =
    p.page !== null ? `page ${p.page}` : p.start_seconds !== null ? `at ${Math.floor(p.start_seconds)} s` : "no page"
  return `${p.course} | ${p.file} | ${at}`
}
function passageBlock(id: string, r: AskResult) {
  const p = r.passages[id]
  return p ? `- ${where(p)}\n${fence(p.text)}` : `- passage ${id}: not found (the file may have been read again)`
}

const squash = (s: string) => s.trim().replace(/\s+/g, " ")

function questionBlock(q: EvalQuestion, r: AskResult | undefined): string {
  const out = [`## ${q.id}: ${q.question}`, ""]
  out.push(`Expected: ${q.covered ? "covered" : "not covered"}`)
  if (q.key_fact) out.push(`Key fact: ${q.key_fact}`)
  if (q.pages?.length) out.push(`Expected pages: ${q.pages.map((p) => `${p.course} p.${p.page}`).join("; ")}`)
  if (q.trap) out.push(`Trap: ${q.trap}`)
  const body = viewOf(r ?? ({} as AskResult))
  const asked = body.answer?.question
  if (asked !== undefined && squash(asked) !== squash(q.question)) {
    out.push(`The question that was ASKED was not the set's now: "${asked}"`)
  }
  out.push("")
  if (!r) return [...out, "NOT ASKED YET", ""].join("\n")
  if (r.pending) {
    out.push(
      "ASKED AND ANSWERED, BUT ITS DETAILS COULD NOT BE READ yet (cost, stored row, passages): run the same command again to fill them in.",
    )
  }
  for (const note of r.notes ?? []) out.push(`Note: ${note}`)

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
  const linked = fits(r)
  if (r.stored && !linked) {
    out.push("The stored row does not fit the answer that came back: its passages and left-out lines are not shown.")
  }
  points.forEach((p, i) => {
    out.push("", `### Point ${i + 1}`, p.text, `Courses: ${p.courses.join(", ") || "none"}`)
    if (linked) {
      const cites = r.stored!.answer.lines[i].cites
      out.push("Sources:", ...(cites.length ? cites.map((id) => passageBlock(id, r)) : ["- none"]))
    }
  })
  const left = linked ? r.stored!.answer.left_out : []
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

// ---- the order of one answer: the raw line first, then the reads, then the full line

/** What the route answered, with the marks taken before it was asked. */
export type Answered = Pick<AskResult, "id" | "at" | "status" | "seconds" | "body"> & {
  marks: Marks
  not_sent?: boolean
}
/** The database reads of one answer. Each may throw. */
export interface Reads {
  /** The audit row's `cost_usd`, or undefined when no row came. */
  cost: () => Promise<unknown>
  stored: () => Promise<{ row: StoredRow | null; older: boolean }>
  passages: (row: StoredRow | null) => Promise<Record<string, Passage>>
}
export interface Tries {
  tries: number
  pauseMs: number
}

/** Each database read of an answer: up to 3 tries, a second apart. */
export const DEFAULT_TRIES: Tries = { tries: 3, pauseMs: 1000 }

async function attempt<T>(
  read: () => Promise<T>,
  { tries, pauseMs }: Tries,
): Promise<{ ok: true; value: T } | { ok: false }> {
  for (let i = 0; i < tries; i++) {
    try {
      return { ok: true, value: await read() }
    } catch {
      if (i < tries - 1 && pauseMs > 0) await new Promise((done) => setTimeout(done, pauseMs))
    }
  }
  return { ok: false }
}

/**
 * Reads what a pending line lacks (each read with up to `tries` tries), and appends the full line with the same id and
 * `at`. A read that still fails is caught: the cost becomes the guess, and the sheet gets a note. It never throws for a read.
 */
export async function settle(
  first: AskResult,
  reads: Reads,
  append: (line: AskResult) => void,
  retry: Tries = DEFAULT_TRIES,
): Promise<AskResult> {
  const notes: string[] = []
  const audit = mayHaveSpent(first.status, first.not_sent) ? await attempt(reads.cost, retry) : null
  if (audit && !audit.ok) notes.push("the audit row could not be read, so its cost is a guess")
  const cost = costOf(first.status, audit?.ok ? audit.value : undefined, first.not_sent)

  let stored: { row: StoredRow | null; older: boolean } = { row: null, older: false }
  if (first.status === 200) {
    const got = await attempt(reads.stored, retry)
    if (got.ok) stored = got.value
    else notes.push("the stored row could not be read, so its passages are not shown")
  }
  let passages: Record<string, Passage> = {}
  if (stored.row) {
    const got = await attempt(() => reads.passages(stored.row), retry)
    if (got.ok) passages = got.value
    else notes.push("the passages could not be read, so they are not shown")
  }
  const full: AskResult = {
    ...first,
    cost_usd: cost.usd,
    cost_note: cost.note,
    stored: stored.row,
    older_gap: stored.older,
    passages,
    pending: false,
    notes,
  }
  append(full)
  return full
}

/**
 * The route has answered (or failed): write the raw line BEFORE any database read, so that a read that fails or a
 * process that stops cannot lose an answer that was paid for. Its cost for now is the guess, so the totals never fall short.
 */
export async function recordAnswer(
  answered: Answered,
  reads: Reads,
  append: (line: AskResult) => void,
  retry?: Tries,
): Promise<AskResult> {
  const guess = costOf(answered.status, undefined, answered.not_sent)
  const first: AskResult = {
    ...answered,
    cost_usd: guess.usd,
    cost_note: guess.usd > 0 ? `its details are not read yet: counted as $${guess.usd.toFixed(2)} for now` : null,
    stored: null,
    older_gap: false,
    passages: {},
    pending: true,
    notes: [],
  }
  append(first)
  return settle(first, reads, append, retry)
}

// ---- the command line

/** Strict: an option it does not know, or one without its value, is an error, and nothing is asked. */
export function readArgs(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      set: { type: "string" },
      out: { type: "string" },
      only: { type: "string" },
      spend: { type: "boolean" },
    },
    strict: true,
    allowPositionals: false,
  })
  return {
    set: values.set,
    out: values.out,
    only: values.only?.split(",").map((s) => s.trim()),
    spend: values.spend === true,
  }
}
