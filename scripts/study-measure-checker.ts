// scripts/study-measure-checker.ts — DEV CLONE ONLY, and it only reads the database. Measures whether a stronger model
// may be asked about the lines the support check refuses. It runs the real writers and the real checkSupport, and
// watches or changes only the model calls, so nothing but the model differs.
//
//   npx tsx scripts/study-measure-checker.ts collect --topic <id> --dir <folder> --spend
//   npx tsx scripts/study-measure-checker.ts collect --course <id> [--chapters 1,3] --dir <folder> --spend
//       SPENDS AI CREDIT: writes a topic's page or a report's chapters without saving them, and adds every line that
//       the model was asked about, with its passages and Haiku's answer, to <folder>/checked.jsonl
//   npx tsx scripts/study-measure-checker.ts ask --set <json> [--model haiku] [--rules <txt>] --dir <folder> --spend
//       SPENDS AI CREDIT: asks Sonnet (or Haiku) about a set's lines, 5 at a time within a `group`; the answers go
//       beside the set. --rules adds lines to the list of reasons to answer false
//
// A line with a number or side that is in none of its passages is dropped by checkSupport before any model is asked, so
// it is in neither command's results.
//
// <folder>/ledger.jsonl has the cost of every call. The folder holds a course's words: it must never be committed.
import { config as loadEnv } from "dotenv"
loadEnv({ path: ".env.local", quiet: true })

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { MODEL_SONNET } from "../functions/src/ai/anthropic"
import { getOpenRouterClient, toOpenRouterModel } from "../functions/src/ai/openrouter"
import { generateReport, groupChapters } from "../functions/src/study/generate-report"
import { generateTopic } from "../functions/src/study/generate-topic"
import { loadPassages, type LoadedPassage } from "../functions/src/study/load-passages"
import { checkSupport } from "../functions/src/study/support-check"
import { devCloneDb } from "./lib/study-dev-clone"

const option = (name: string) => {
  const at = process.argv.indexOf(name)
  return at === -1 ? undefined : process.argv[at + 1]
}

/** The owner's limit for one folder's measurement, less what one more call could cost. --limit changes it. */
const STOP_AT_USD = Number(option("--limit") ?? 0.95)
if (!Number.isFinite(STOP_AT_USD)) throw new Error("--limit is an amount in dollars, such as 0.5")

export interface MeasuredLine {
  id: string
  /** The write-up it is from. Lines of different ones are never asked about in one call. */
  group: string
  text: string
  sources: { id: string; file: string; page: number | null; text: string }[]
}
/** Haiku's answer: null when it gave none that can be used. */
type CheckedLine = MeasuredLine & { haiku: boolean | null }

type Body = { model: string; messages: { role: string; content: unknown }[]; [key: string]: unknown }
type Answer = { usage?: { cost?: number }; choices?: { message?: { content?: string | null } }[] }

/** Every model call of this process goes through here: `change` may alter it, `seen` is told what came back. */
function watchCalls(dir: string, change: (body: Body) => Body, seen: (body: Body, content: string) => void) {
  const ledger = join(dir, "ledger.jsonl")
  let spent = existsSync(ledger)
    ? readFileSync(ledger, "utf8")
        .trim()
        .split("\n")
        .reduce((n, row) => n + (JSON.parse(row) as { usd: number }).usd, 0)
    : 0
  const completions = getOpenRouterClient().chat.completions
  const real = completions.create.bind(completions) as unknown as (body: Body, options: unknown) => Promise<Answer>
  const watched = async (given: Body, options: unknown) => {
    if (spent >= STOP_AT_USD) throw new Error(`stopped: $${spent.toFixed(4)} is spent`)
    const body = change(given)
    const started = Date.now()
    const answer = await real(body, options)
    const usd = answer.usage?.cost
    if (typeof usd !== "number") throw new Error("stopped: a call came back without its cost")
    spent += usd
    appendFileSync(
      ledger,
      `${JSON.stringify({ at: new Date().toISOString(), model: body.model, usd, ms: Date.now() - started })}\n`,
    )
    seen(body, answer.choices?.[0]?.message?.content ?? "")
    return answer
  }
  completions.create = watched as unknown as typeof completions.create
  return () => spent
}

/** The dev clone with every write refused, and the run's own study_outputs row played by `row`. */
function readOnlyDb(row: Record<string, unknown>) {
  const db = devCloneDb()
  const done = Promise.resolve({ data: [row], error: null })
  const played: Record<string, unknown> = { then: done.then.bind(done) }
  for (const method of ["update", "eq", "select"]) played[method] = () => played
  return {
    from: (table: string) =>
      table === "study_outputs"
        ? played
        : { select: (...args: [string]) => (db.from(table).select as (...a: unknown[]) => unknown)(...args) },
    rpc: (name: string, args: object) => {
      if (name !== "match_study_chunks") throw new Error(`read only: ${name} is not called from here`)
      return db.rpc(name, args)
    },
  } as unknown as Parameters<typeof generateTopic>[0]
}

/** The lines of one support check call, read back from what was sent, with the answer to each. */
function linesOf(user: string, content: string, group: string, passages: LoadedPassage[]): CheckedLine[] {
  const verdict = new Map(
    [...content.matchAll(/"line"\s*:\s*(\d+)\s*,\s*"supported"\s*:\s*(true|false)/g)].map((m) => [
      m[1],
      m[2] === "true",
    ]),
  )
  return [...user.matchAll(/<line n="(\d+)">\n<text>([\s\S]*?)<\/text>\n([\s\S]*?)\n<\/line>/g)].map(
    ([, n, text, rest]) => ({
      id: "",
      group,
      text,
      haiku: verdict.get(n) ?? null,
      sources: [...rest.matchAll(/<source>\n([\s\S]*?)\n<\/source>/g)].map(([, source]) => {
        const p = passages.find((x) => x.text === source)
        return { id: p?.id ?? "?", file: p?.file_name ?? "?", page: p?.page_number ?? null, text: source }
      }),
    }),
  )
}

async function collect(dir: string) {
  const db = devCloneDb()
  const [topicId, courseId] = [option("--topic"), option("--course")]
  const id = topicId ?? courseId
  if (!id) throw new Error("give --topic <id> or --course <id>")
  const subject = await db
    .from(topicId ? "study_topics" : "study_courses")
    .select("title, business_id")
    .eq("id", id)
    .single()
  if (subject.error) throw new Error(subject.error.message)
  const { title, business_id: businessId } = subject.data as { title: string; business_id: string }
  const courses = topicId
    ? ((await db.from("study_courses").select("id").eq("business_id", businessId)).data as { id: string }[])
    : [{ id }]
  const client = db as unknown as Parameters<typeof loadPassages>[0]
  const passages = (await Promise.all(courses.map((c) => loadPassages(client, { businessId, courseId: c.id })))).flat()

  // Chapters that are not wanted are given as already written.
  const wanted = option("--chapters")?.split(",").map(Number)
  const skipped = wanted ? groupChapters(passages).filter((_, i) => !wanted.includes(i + 1)) : []
  const draft = skipped.length
    ? { modules: [{ chapters: skipped.map((c) => ({ source_hash: c.source_hash, sections: [], dropped: 0 })) }] }
    : null

  const group = `${topicId ? "topic" : "report"} ${title} ${new Date().toISOString()}`
  const counts = { checked: 0, refused: 0 }
  const spent = watchCalls(
    dir,
    (body) => body,
    (body, content) => {
      if (!String(body.messages[0].content).startsWith("You check lines written")) return
      for (const line of linesOf(String(body.messages[1].content), content, group, passages)) {
        counts.checked++
        if (!line.haiku) counts.refused++
        appendFileSync(join(dir, "checked.jsonl"), `${JSON.stringify(line)}\n`)
      }
    },
  )
  const row = { id: "measured", course_id: courseId ?? null, topic_id: topicId ?? null, draft, cost_usd: 0 }
  const run = { businessId, outputId: "measured", runToken: "measured" }
  const outcome = await (topicId ? generateTopic : generateReport)(readOnlyDb(row), run)
  console.log(
    `${group}: ${outcome}, ${counts.checked} checked, ${counts.refused} refused, $${spent().toFixed(4)} in all`,
  )
}

async function ask(dir: string) {
  const file = option("--set")
  if (!file) throw new Error("give --set <json>")
  const set = JSON.parse(readFileSync(file, "utf8")) as MeasuredLine[]
  const model = option("--model") ?? "sonnet"
  if (model !== "sonnet" && model !== "haiku") throw new Error("--model is sonnet or haiku")
  const sonnet = toOpenRouterModel(MODEL_SONNET)
  const rules = option("--rules") ? readFileSync(option("--rules")!, "utf8") : ""
  const last = "- you are not sure.\n"
  const withRules = (body: Body): Body => {
    const [system, ...rest] = body.messages
    const parts = String(system.content).split(last)
    if (parts.length !== 2) throw new Error("the check's instructions have changed: the rules have no place to go")
    return { ...body, messages: [{ ...system, content: parts.join(rules + last) }, ...rest] }
  }
  // Its thinking cannot be turned off, so it needs room for it.
  const spent = watchCalls(
    dir,
    (given) => {
      const body = withRules(given)
      return model === "haiku" ? body : { ...body, model: sonnet, max_tokens: 4000, reasoning: { effort: "low" } }
    },
    () => {},
  )
  const out: { id: string; supported: boolean | null }[] = []
  for (const group of new Set(set.map((l) => l.group))) {
    const own = set.filter((l) => l.group === group)
    const passagesById = new Map(own.flatMap((l) => l.sources.map((s) => [s.id, s] as const)))
    const idOf = new Map<unknown, string>()
    const lines = own.map((l) => {
      const line = { text: l.text, cites: l.sources.map((s) => s.id) }
      idOf.set(line, l.id)
      return line
    })
    await checkSupport(lines, passagesById, undefined, ({ lines: batch, verdicts }) => {
      batch.forEach((line, i) => out.push({ id: idOf.get(line)!, supported: verdicts?.get(i + 1) ?? null }))
      writeFileSync(file.replace(/\.json$/, `-${model}.json`), JSON.stringify(out, null, 1))
    })
  }
  const yes = out.filter((o) => o.supported).length
  console.log(`${out.length} of ${set.length} asked, ${yes} yes, $${spent().toFixed(4)} in all`)
}

async function main() {
  const dir = option("--dir")
  if (!dir || !existsSync(dir)) throw new Error("give --dir <an existing folder>")
  if (!process.argv.includes("--spend")) throw new Error("this spends AI credit: add --spend")
  if (process.argv[2] === "collect") await collect(dir)
  else if (process.argv[2] === "ask") await ask(dir)
  else throw new Error("collect or ask")
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
