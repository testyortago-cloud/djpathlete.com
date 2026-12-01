/**
 * Replays a REAL full-program request through a checkout's program orchestrator, on the dev clone, and
 * reports what the selector picked: tiers in working slots, mobility drills, prep slots, retries, cost.
 * Built 2026-12-01 to measure the difficulty floor and mobility cap (functions/src/ai/working-slots.ts)
 * against the requests behind the coach's logged edits. Sibling of replay-week-generation.ts.
 *
 *   npx tsx scripts/replay-program-generation.ts --requests <file.json> --id <program id prefix> \
 *     [--weeks 3] [--root <checkout to test>] [--variant branch] [--out tmp/program-replays.jsonl] [--keep]
 *
 * --requests: [{ program_id, coach_id, request }], request being programs.ai_generation_params.request.
 * --root:     the checkout whose functions/src/ai runs (default: this one). Point it at the main checkout
 *             for a control run with the same harness.
 * --weeks:    stop after this many weeks. The run is stopped from the progress callback, so nothing after
 *             the week loop runs: no continuation job is queued and no usage history is recorded.
 *
 * WRITES a program and its weeks to the dev clone, then DELETES them, the generation log and the saved
 * planning messages (unless --keep). Refuses any database but the dev clone. Sends no email and touches
 * no Firestore document: no job id and no deadline are passed.
 */
import { config } from "dotenv"
import path from "node:path"
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { format } from "node:util"
import { pathToFileURL } from "node:url"

config({ path: path.resolve(process.cwd(), ".env.local"), quiet: true })
process.env.GOOGLE_CLOUD_PROJECT ||= "probe-local"
process.env.GCLOUD_PROJECT ||= "probe-local"
process.env.SUPABASE_URL ||= process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""
if (!process.env.SUPABASE_URL.includes("anjvztjiokcgiyhobknq")) {
  throw new Error(`Refusing to run: SUPABASE_URL is not the dev clone (${process.env.SUPABASE_URL})`)
}

const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? undefined : args[i + 1]
}
const need = (name: string) => {
  const v = flag(name)
  if (!v) throw new Error(`--${name} is required`)
  return v
}

const PREP_ROLES = new Set(["warm_up", "activation", "cool_down"])

class StopReplay extends Error {}

type Usage = { calls: number; prompt: number; completion: number; cached: number; reported_cost: number }
type Row = {
  week_number: number
  day_of_week: number
  order_index: number
  slot_role: string | null
  exercises: { name: string; difficulty: string; difficulty_score: number | null; category: string[]; is_bodyweight: boolean } | null
}

function measure(rows: Row[]) {
  const working = rows.filter((r) => !PREP_ROLES.has(r.slot_role ?? ""))
  const tier = (t: string) => working.filter((r) => r.exercises?.difficulty === t).length
  const isFiller = (r: Row) => {
    const c = r.exercises?.category ?? []
    return c.length > 0 && c.every((x) => x === "mobility" || x === "flexibility")
  }
  return {
    rows: rows.length,
    days: new Set(rows.map((r) => `${r.week_number}:${r.day_of_week}`)).size,
    working: working.length,
    prep_slots: rows.length - working.length,
    beginner: tier("beginner"),
    intermediate: tier("intermediate"),
    advanced: tier("advanced"),
    filler_in_working: working.filter(isFiller).length,
    bodyweight_in_working: working.filter((r) => r.exercises?.is_bodyweight).length,
  }
}

async function main() {
  const root = path.resolve(flag("root") ?? process.cwd())
  const idPrefix = need("id")
  const maxWeeks = Number(flag("weeks") ?? 3)
  const variant = flag("variant") ?? "branch"
  const out = flag("out") ?? "tmp/program-replays.jsonl"
  const label = `${idPrefix.slice(0, 8)}-${variant}-${Date.now().toString(36)}`
  const dir = path.dirname(out)
  mkdirSync(path.join(dir, "replays"), { recursive: true })

  const all = JSON.parse(readFileSync(need("requests"), "utf8")) as Array<{
    program_id: string
    coach_id: string
    request: Record<string, unknown>
  }>
  const entry = all.find((r) => r.program_id.startsWith(idPrefix))
  if (!entry) throw new Error(`no request with program id starting ${idPrefix}`)
  // notify_email never reaches a replay; replay_label is how the program this run creates is found again.
  const { notify_email: _dropped, ...rest } = entry.request
  const request = { ...rest, replay_label: label }

  // Everything the orchestrator logs goes to a file (it quotes the coach's instructions); the counters
  // below are read off the lines as they pass.
  const logPath = path.join(dir, "replays", `${label}.log`)
  const attempts = new Map<number, number>()
  const misses = new Map<number, string>()
  const marked = new Map<number, string>()
  let ceilingRejections = 0
  let floorRetries = 0
  const say = console.log.bind(console)
  const capture = (...a: unknown[]) => {
    const line = format(...a)
    appendFileSync(logPath, line + "\n")
    let m = line.match(/Week (\d+) attempt (\d+)\/\d+/)
    if (m) attempts.set(Number(m[1]), Number(m[2]))
    m = line.match(/Week (\d+) working slots: (\d+ of \d+) hold a prep-only/)
    if (m) misses.set(Number(m[1]), m[2])
    m = line.match(/Week (\d+): (\d+ of \d+) library exercises marked prep-only/)
    if (m) marked.set(Number(m[1]), m[2])
    ceilingRejections += (line.match(/exceeds max_score|exceeds ceiling/g) ?? []).length
    floorRetries += (line.match(/PREP-ONLY EXERCISES IN WORKING SLOTS/g) ?? []).length
  }
  console.log = capture
  console.warn = capture
  console.error = capture

  const load = (p: string) => import(pathToFileURL(path.join(root, p)).href)
  const { getSupabase } = await load("functions/src/lib/supabase.ts")
  const supabase = getSupabase()

  // Usage off every completion the shared client returns (the SDK does not use globalThis.fetch).
  const usage = new Map<string, Usage>()
  const record = (model: string, u: Record<string, any> | undefined) => {
    if (!u) return
    const row = usage.get(model) ?? { calls: 0, prompt: 0, completion: 0, cached: 0, reported_cost: 0 }
    row.calls++
    row.prompt += u.prompt_tokens ?? 0
    row.completion += u.completion_tokens ?? 0
    row.cached += u.prompt_tokens_details?.cached_tokens ?? 0
    row.reported_cost += typeof u.cost === "number" ? u.cost : 0
    usage.set(model, row)
  }
  const { getOpenRouterClient } = await load("functions/src/ai/openrouter.ts")
  type Completion = { usage?: Record<string, any> }
  const completions = getOpenRouterClient().chat.completions as unknown as {
    create: (body: { model?: string }, opts?: unknown) => Promise<Completion>
    stream: (body: { model?: string }, opts?: unknown) => { finalChatCompletion: () => Promise<Completion> }
  }
  const originalCreate = completions.create.bind(completions)
  completions.create = async (body, opts) => {
    const res = await originalCreate(body, opts)
    record(body.model ?? "unknown", res?.usage)
    return res
  }
  const originalStream = completions.stream.bind(completions)
  completions.stream = (body, opts) => {
    const s = originalStream(body, opts)
    const final = s.finalChatCompletion.bind(s)
    s.finalChatCompletion = async () => {
      const res = await final()
      record(body.model ?? "unknown", res?.usage)
      return res
    }
    return s
  }

  const { generateProgramSync } = await load("functions/src/ai/orchestrator.ts")
  const started = Date.now()
  let failure: string | null = null
  try {
    await generateProgramSync(request, entry.coach_id, undefined, undefined, undefined, async (_s: string, _c: number, _t: number, detail?: string) => {
      const done = detail?.match(/^Week (\d+)\/\d+ done/)
      if (done && Number(done[1]) >= maxWeeks) throw new StopReplay()
    })
  } catch (e) {
    if (!(e instanceof StopReplay)) failure = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
  }
  const seconds = (Date.now() - started) / 1000
  await new Promise((r) => setTimeout(r, 1500))

  const { data: programs, error: findError } = await supabase
    .from("programs")
    .select("id, ai_generation_params")
    .eq("ai_generation_params->request->>replay_label", label)
  if (findError) throw new Error(`could not find the replay program: ${findError.message}`)
  const programId: string | null = programs?.[0]?.id ?? null

  let rows: Row[] = []
  if (programId) {
    const res = await supabase
      .from("program_exercises")
      .select("week_number, day_of_week, order_index, slot_role, exercises(name, difficulty, difficulty_score, category, is_bodyweight)")
      .eq("program_id", programId)
      .order("week_number")
      .order("day_of_week")
      .order("order_index")
    if (res.error) throw new Error(`could not read the replay rows: ${res.error.message}`)
    rows = (res.data ?? []) as unknown as Row[]
  }

  // Clean up exactly what this run wrote.
  let cleaned = "kept (--keep)"
  if (!args.includes("--keep")) {
    const { data: logs } = await supabase.from("ai_generation_log").select("id").eq("input_params->>replay_label", label)
    const logIds = (logs ?? []).map((l: { id: string }) => l.id)
    const steps: Array<[string, { error: { message: string } | null }]> = []
    if (programId) {
      steps.push(["program_exercises", await supabase.from("program_exercises").delete().eq("program_id", programId)])
      steps.push(["programs", await supabase.from("programs").delete().eq("id", programId)])
    }
    if (logIds.length > 0) {
      steps.push([
        "ai_conversation_history",
        await supabase.from("ai_conversation_history").delete().in("session_id", logIds.map((id: string) => `gen-${id}`)),
      ])
      steps.push(["ai_generation_log", await supabase.from("ai_generation_log").delete().in("id", logIds)])
    }
    const failed = steps.filter(([, r]) => r.error)
    cleaned = failed.length
      ? `CLEANUP FAILED on ${failed.map(([t, r]) => `${t}: ${r.error!.message}`).join("; ")} (program ${programId}, logs ${logIds.join(",")})`
      : `program ${programId ?? "none"} + ${logIds.length} log(s) deleted`
  }

  const weeks = [...new Set(rows.map((r) => r.week_number))].sort((a, b) => a - b)
  const perWeek = Object.fromEntries(weeks.map((w) => [w, measure(rows.filter((r) => r.week_number === w))]))
  const total = measure(rows)
  const reported = [...usage.values()].reduce((s, u) => s + u.reported_cost, 0)
  const summary = {
    label,
    program: entry.program_id.slice(0, 8),
    variant,
    root,
    weeks_built: weeks.length,
    seconds: Number(seconds.toFixed(1)),
    failure,
    total,
    per_week: perWeek,
    selector_attempts: Object.fromEntries(attempts),
    prep_only_marked: Object.fromEntries(marked),
    prep_only_in_working: Object.fromEntries(misses),
    floor_retries: floorRetries,
    ceiling_rejections: ceilingRejections,
    reported_cost_usd: Number(reported.toFixed(4)),
    per_model: Object.fromEntries(usage),
    cleaned,
  }
  appendFileSync(out, JSON.stringify(summary) + "\n")
  writeFileSync(
    path.join(dir, "replays", `${label}.rows.json`),
    JSON.stringify(
      rows.map((r) => ({
        week: r.week_number,
        day: r.day_of_week,
        order: r.order_index,
        role: r.slot_role,
        name: r.exercises?.name,
        difficulty: r.exercises?.difficulty,
        score: r.exercises?.difficulty_score,
        category: r.exercises?.category,
      })),
      null,
      1,
    ),
  )

  const pct = (n: number) => (total.working ? `${Math.round((100 * n) / total.working)}%` : "-")
  say(
    `REPLAY ${summary.program} ${variant}: ${failure ? `FAILED ${failure}` : `${weeks.length} wk`}, ${total.rows} rows | working ${total.working}: ` +
      `B ${pct(total.beginner)} I ${pct(total.intermediate)} A ${pct(total.advanced)} | mobility drills in working ${total.filler_in_working} | ` +
      `prep slots ${total.prep_slots} | attempts ${[...attempts].map(([w, a]) => `w${w}:${a}`).join(" ")} | floor retries ${floorRetries} | ` +
      `ceiling rejections ${ceilingRejections} | ${summary.seconds}s | $${summary.reported_cost_usd} | ${cleaned}`,
  )
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.stack : e}\n`)
  process.exitCode = 1
})
