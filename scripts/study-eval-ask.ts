// scripts/study-eval-ask.ts — DEV CLONE ONLY, and only against the dev server on http://localhost:3050. Asks a set of
// questions through the REAL route (POST /api/admin/study/ask), one at a time, each ONCE, and writes a sheet on which a
// person can judge every point against the passage it cites. It does not judge whether a point is true.
//
//   npx tsx scripts/study-eval-ask.ts --set <questions.json> --out <folder> [--only C1,N2] [--spend]
//
//   Without --spend it prints what it would do and stops. With it, every question is paid for (about 1 to 3 cents).
//   The set: { business_id, max_usd, questions: [{ id, covered, question, key_fact?, pages?: [{ course, page }], trap? }] }
//   `pages[].course` is the course's title or its id.
//
// <folder>/results.jsonl: one line a question, written the moment it is answered, with the route's whole answer.
// <folder>/sheet.md: for the person who judges. A second run on the same folder asks only the ids that have no answer yet
// (an error is not one) and writes the sheet again.
// The folder holds a course's words: inside the repository it must be ignored by git.
//
// Every question is sent once, with no retry: an answer that is an error is written down as one, and the run goes on.
// It stops after two errors in a row, at a 402 or a 429, and before a question when what was spent plus the dearest
// question so far would pass max_usd. The cost of a question is its AUDIT row's cost_usd (action study.question_asked),
// not the stored row's: a question no course covers is counted on a nearly same open gap, whose cost adds up.
import { config as loadEnv } from "dotenv"
loadEnv({ path: ".env.local", quiet: true })

import { execFileSync, spawnSync } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import {
  afterAnswer,
  costOf,
  doneIds,
  NEVER_SPENDS,
  outRefusal,
  parseSet,
  renderSheet,
  startState,
  stopBefore,
  type AskResult,
  type EvalSet,
  type Passage,
  type StoredRow,
} from "./lib/study-eval-ask"
import { devCloneDb } from "./lib/study-dev-clone"

const APP = "http://localhost:3050"
const ASK_TIMEOUT_MS = 200_000 // the route's maxDuration is 180 s
const AUDIT_WAIT_MS = [0, 1000, 2000, 3000, 4000, 5000]

const option = (name: string) => {
  const at = process.argv.indexOf(name)
  return at === -1 ? undefined : process.argv[at + 1]
}

const db = devCloneDb()

/** The dev admin's session cookie, from the dev-only login route. */
async function login(businessId: string) {
  const res = await fetch(`${APP}/api/dev/login?callbackUrl=/admin/dashboard`, { redirect: "manual" })
  const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0])
  if (!cookies.length)
    throw new Error(`the dev login gave no cookie (status ${res.status}): is the dev server up on ${APP}?`)
  return [...cookies, `djp_business=${businessId}`].join("; ")
}

const firstOf = async <T>(query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>) => {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data?.[0] ?? null
}

/** Marks taken from the DATABASE's own clock before a request, so the two clocks never have to agree. */
async function marksBefore(businessId: string) {
  const [question, audit] = await Promise.all([
    firstOf<{ last_asked_at: string }>(
      db
        .from("study_questions")
        .select("last_asked_at")
        .eq("business_id", businessId)
        .order("last_asked_at", { ascending: false })
        .limit(1),
    ),
    firstOf<{ created_at: string }>(
      db
        .from("audit_logs")
        .select("created_at")
        .eq("action", "study.question_asked")
        .order("created_at", { ascending: false })
        .limit(1),
    ),
  ])
  return { question: question?.last_asked_at ?? null, audit: audit?.created_at ?? null }
}

/**
 * The cost on the audit row of the request: the newest one since the mark that has a cost on it (a request that never
 * reached the model leaves a row without one, and a late one of those must not be taken for this). The row is written
 * after the response, so wait for it a few seconds.
 */
async function auditCost(since: string | null): Promise<unknown> {
  for (const wait of AUDIT_WAIT_MS) {
    await new Promise((ok) => setTimeout(ok, wait))
    let query = db
      .from("audit_logs")
      .select("metadata")
      .eq("action", "study.question_asked")
      .order("created_at", { ascending: false })
      .limit(5)
    if (since) query = query.gt("created_at", since)
    const { data, error } = await query
    if (error) throw new Error(error.message)
    const costs = (data as { metadata: { cost_usd?: unknown } | null }[]).map((r) => r.metadata?.cost_usd)
    const found = costs.find((c) => typeof c === "number")
    if (found !== undefined) return found
  }
  return undefined
}

/** The row the route stored: this business's newest after the request began. Not found by its text: a gap keeps the first's. */
async function storedRow(businessId: string, since: string | null) {
  let query = db
    .from("study_questions")
    .select("id, question, times_asked, created_at, last_asked_at, answer")
    .eq("business_id", businessId)
    .order("last_asked_at", { ascending: false })
    .limit(1)
  if (since) query = query.gt("last_asked_at", since)
  const row = (await firstOf(query)) as StoredRow | null
  return { row, older: row !== null && since !== null && row.created_at <= since }
}

/** The text of every passage an answer cites or left out, with its course and file, as it is now. */
async function passagesOf(businessId: string, row: StoredRow | null): Promise<Record<string, Passage>> {
  const ids = [
    ...new Set([
      ...(row?.answer.lines ?? []).flatMap((l) => l.cites),
      ...(row?.answer.left_out ?? []).flatMap((l) => l.cites),
    ]),
  ]
  if (!ids.length) return {}
  const chunks = await db
    .from("study_chunks")
    .select("id, course_id, file_id, page_number, start_seconds, text")
    .eq("business_id", businessId)
    .in("id", ids)
  if (chunks.error) throw new Error(chunks.error.message)
  const rows = chunks.data as {
    id: string
    course_id: string
    file_id: string
    page_number: number | null
    start_seconds: number | null
    text: string
  }[]
  const [courses, files] = await Promise.all([
    db
      .from("study_courses")
      .select("id, title")
      .eq("business_id", businessId)
      .in("id", [...new Set(rows.map((r) => r.course_id))]),
    db
      .from("study_files")
      .select("id, original_name")
      .eq("business_id", businessId)
      .in("id", [...new Set(rows.map((r) => r.file_id))]),
  ])
  if (courses.error || files.error) throw new Error((courses.error ?? files.error)!.message)
  const title = new Map((courses.data as { id: string; title: string }[]).map((c) => [c.id, c.title]))
  const name = new Map((files.data as { id: string; original_name: string }[]).map((f) => [f.id, f.original_name]))
  return Object.fromEntries(
    rows.map((c) => [
      c.id,
      {
        course_id: c.course_id,
        course: title.get(c.course_id) ?? "(course gone)",
        file: name.get(c.file_id) ?? "(file gone)",
        page: c.page_number,
        start_seconds: c.start_seconds === null ? null : Number(c.start_seconds),
        text: c.text,
      },
    ]),
  )
}

/** Refuses before any money is spent when an expected page names a course the business does not have. */
async function checkPagesNameCourses(set: EvalSet) {
  const { data, error } = await db.from("study_courses").select("id, title").eq("business_id", set.business_id)
  if (error) throw new Error(error.message)
  const known = data as { id: string; title: string }[]
  if (!known.length) throw new Error("that business has no courses on the dev clone")
  for (const q of set.questions) {
    q.pages?.forEach((p, i) => {
      if (!known.some((c) => c.id === p.course || c.title.trim().toLowerCase() === p.course.trim().toLowerCase())) {
        throw new Error(
          `question ${q.id}: pages[${i}].course is neither the title nor the id of a course of this business`,
        )
      }
    })
  }
}

/** One question, asked once. Never throws for what the server or the connection does. */
async function ask(set: EvalSet, id: string, question: string, cookie: string): Promise<AskResult> {
  const businessId = set.business_id
  const marks = await marksBefore(businessId)
  const started = Date.now()
  let status: number | null = null
  let body: unknown = null
  try {
    const res = await fetch(`${APP}/api/admin/study/ask`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: APP },
      body: JSON.stringify({ question }),
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    })
    status = res.status
    const raw = await res.text()
    try {
      body = JSON.parse(raw)
    } catch {
      body = raw.slice(0, 500)
    }
  } catch (err) {
    body = { error: `no answer: ${(err as Error).name}` }
  }
  const seconds = (Date.now() - started) / 1000

  const spends = status === null || !NEVER_SPENDS.has(status)
  const { usd, note } = costOf(status, spends ? await auditCost(marks.audit) : undefined)
  const { row, older } = status === 200 ? await storedRow(businessId, marks.question) : { row: null, older: false }
  return {
    id,
    at: new Date().toISOString(),
    status,
    seconds,
    body,
    cost_usd: usd,
    cost_note: note,
    stored: row,
    older_gap: older,
    passages: await passagesOf(businessId, row),
  }
}

function readResults(file: string): AskResult[] {
  if (!existsSync(file)) return []
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return JSON.parse(l) as AskResult
      } catch {
        throw new Error(`${file} line ${i + 1} is not JSON: remove it or the file, then run again`)
      }
    })
}

async function main() {
  const [setFile, outOption] = [option("--set"), option("--out")]
  if (!setFile || !outOption) throw new Error("usage: --set <questions.json> --out <folder> [--only C1,N2] [--spend]")
  const set = parseSet(JSON.parse(readFileSync(setFile, "utf8")))
  const out = resolve(outOption)
  const [resultsFile, sheetFile] = [join(out, "results.jsonl"), join(out, "sheet.md")]
  const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim()
  const refusal = outRefusal(
    [resultsFile, sheetFile],
    repo,
    (f) => spawnSync("git", ["check-ignore", "-q", f], { cwd: repo }).status === 0,
  )
  if (refusal) throw new Error(refusal)

  const only = option("--only")
    ?.split(",")
    .map((s) => s.trim())
  const unknown = (only ?? []).filter((id) => !set.questions.some((q) => q.id === id))
  if (unknown.length) throw new Error(`--only names ids that are not in the set: ${unknown.join(", ")}`)
  await checkPagesNameCourses(set)

  const before = readResults(resultsFile)
  const done = doneIds(before)
  const todo = set.questions.filter((q) => (!only || only.includes(q.id)) && !done.has(q.id))
  const state0 = startState(before)
  console.log(
    `${set.questions.length} questions in the set, ${done.size} answered already, ${todo.length} to ask` +
      `${before.length ? `, $${state0.spent.toFixed(4)} spent in this folder` : ""}. Limit $${set.max_usd}.`,
  )
  if (!process.argv.includes("--spend")) {
    console.log(
      `To ask: ${todo.map((q) => q.id).join(", ") || "(nothing)"}\nThis spends AI credit on the dev clone: add --spend.`,
    )
    return
  }

  mkdirSync(out, { recursive: true })
  const results = [...before]
  let state = state0
  let stopped: string | null = null
  try {
    const cookie = todo.length ? await login(set.business_id) : ""
    for (const q of todo) {
      stopped = stopBefore(state, set.max_usd)
      if (stopped) break
      const result = await ask(set, q.id, q.question, cookie)
      appendFileSync(resultsFile, `${JSON.stringify(result)}\n`)
      results.push(result)
      const next = afterAnswer(state, { status: result.status, body: result.body, usd: result.cost_usd })
      state = next.state
      console.log(
        `${q.id}: ${result.status ?? "no answer"} in ${result.seconds.toFixed(1)} s, $${result.cost_usd.toFixed(4)}${result.cost_note ? " (guessed)" : ""}, $${state.spent.toFixed(4)} in all`,
      )
      if (next.stop) {
        stopped = next.stop
        break
      }
    }
  } finally {
    // Also when something went wrong halfway: the results are already on disk, and the sheet shows them.
    writeFileSync(sheetFile, renderSheet(set, results))
    console.log(`sheet: ${sheetFile}`)
  }
  if (stopped) {
    console.error(`STOPPED: ${stopped}`)
    process.exit(2)
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
