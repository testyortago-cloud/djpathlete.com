// scripts/study-check-lines.ts — DEV CLONE ONLY. Writes and checks ONE module of an overview through the same
// functions the real run uses, and shows which lines were left out and why. Saves nothing to the database: the lines
// and a readable report go to the --out folder.
//
//   npm run study:check-lines -- --course <id> --module <id>                       the cost, and stops. Spends nothing.
//   npm run study:check-lines -- --course <id> --module <id> --out <dir> --spend   SPENDS AI CREDIT: writes and checks
//   npm run study:check-lines -- --lines <json> [--out <dir> --spend]              checks saved lines again, without
//                                                                                  writing (well under a cent)
import { config as loadEnv } from "dotenv"
loadEnv({ path: ".env.local", quiet: true })

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { z } from "zod"
import { costOfError } from "../functions/src/study/ask-model"
import type { CitedLine } from "../functions/src/study/citations"
import { MAX_TOKENS, MODULE_INSTRUCTION, MODULE_SECTIONS, sourceHash } from "../functions/src/study/generate-overview"
import { loadPassages, type LoadedPassage } from "../functions/src/study/load-passages"
import { SUPPORT_BATCH_SIZE, type CheckedBatch } from "../functions/src/study/support-check"
import { checkWrittenLines, writeCitedLines, type CheckedLines } from "../functions/src/study/write-cited"
import { costLabel, estimateGenerationCost, PRICES_PER_MILLION } from "../lib/study/estimate"
import { MODULE_TOKENS } from "../lib/study/overview-plan"
import { devCloneDb } from "./lib/study-dev-clone"

const savedLines = z.object({
  course: z.string(),
  module: z.string(),
  /** Of the module's passages when the lines were written: checked against others, the results could not be compared. */
  source_hash: z.string(),
  sections: z.array(
    z.object({ key: z.string(), lines: z.array(z.object({ text: z.string(), cites: z.array(z.string()) })) }),
  ),
})
type SavedLines = z.infer<typeof savedLines>

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length
const wordsIn = (passages: { text: string }[]) => passages.reduce((n, p) => n + words(p.text), 0)

/** What the checker alone costs: its instructions for each batch, and every line with the full text it cites. */
function estimateCheck({ sections }: SavedLines, passages: LoadedPassage[]): number {
  const wordsOf = new Map(passages.map((p) => [p.id, words(p.text)]))
  const lines = sections.flatMap((s) => s.lines)
  const sent = lines.reduce((n, l) => n + words(l.text) + l.cites.reduce((m, id) => m + (wordsOf.get(id) ?? 0), 0), 0)
  // Roughly: 600 tokens of instructions a batch, 1.35 tokens a word, 50 a line for the tags, 25 for its verdict.
  const input = 600 * Math.ceil(lines.length / SUPPORT_BATCH_SIZE) + 1.35 * sent + 50 * lines.length
  const { haiku } = PRICES_PER_MILLION
  return (input * haiku.input + 25 * lines.length * haiku.output) / 1_000_000
}

const fenced = (text: string) => `~~~text\n${text.replaceAll("~~~", "~ ~ ~")}\n~~~`

/** Every line in the order it was checked, then those dropped before the check. */
export function report(title: string, out: CheckedLines, batches: CheckedBatch[], passages: LoadedPassage[]): string {
  const passageById = new Map(passages.map((p) => [p.id, p]))
  const place = new Map<CitedLine, { batch: number; n: number; verdict: string }>()
  batches.forEach(({ lines, verdicts }, b) =>
    lines.forEach((line, i) => {
      const said = verdicts?.get(i + 1)
      const verdict = !verdicts
        ? "its answer could not be trusted"
        : said === undefined
          ? "gave no verdict"
          : said
            ? "yes"
            : "no"
      place.set(line, { batch: b + 1, n: i + 1, verdict })
    }),
  )
  const rows = [
    ...out.sections.flatMap((s) => s.lines.map((line) => ({ section: s.key, line, result: "KEPT" }))),
    ...out.droppedLines.map(({ section, line, reason }) => ({ section, line, result: `LEFT OUT (${reason})` })),
  ]
  const order = (line: CitedLine) => {
    const at = place.get(line)
    return at ? at.batch * SUPPORT_BATCH_SIZE + at.n : Number.MAX_SAFE_INTEGER
  }
  rows.sort((a, b) => order(a.line) - order(b.line))

  const kept = rows.length - out.droppedLines.length
  const counts = Object.entries(out.dropped).map(([reason, n]) => `${reason} ${n}`)
  const source = (id: string) => {
    const p = passageById.get(id)
    if (!p) return `- ${id}: not one of this module's passages`
    const at =
      p.page_number !== null ? `, page ${p.page_number}` : p.start_seconds !== null ? `, ${p.start_seconds} s` : ""
    return `Passage ${id} (${p.file_name}${at}):\n\n${fenced(p.text)}`
  }
  return [
    `# ${title}`,
    `${rows.length} lines: ${kept} kept, ${out.droppedLines.length} left out (${counts.join(", ")}). Cost $${out.costUsd.toFixed(5)}.`,
    "## The checker's answers",
    ...batches.map(
      ({ lines, answer, verdicts }, i) =>
        `Batch ${i + 1}, ${lines.length} lines${verdicts ? "" : ": COULD NOT BE TRUSTED, so all were dropped"}\n\n${fenced(answer)}`,
    ),
    "## The lines",
    ...rows.map(({ section, line, result }) => {
      const at = place.get(line)
      const where = at ? `batch ${at.batch}, line ${at.n}, checker: ${at.verdict}` : "never sent to the checker"
      return [`### ${result}: ${section}, ${where}`, line.text || "(no text)", ...line.cites.map(source)].join("\n\n")
    }),
  ].join("\n\n")
}

export async function main(argv: string[]) {
  const db = devCloneDb()
  const option = (name: string) => {
    const at = argv.indexOf(name)
    const value = at === -1 ? undefined : argv[at + 1]
    if (at !== -1 && (!value || value.startsWith("--"))) throw new Error(`${name} needs a value`)
    return value
  }
  const linesFile = option("--lines")
  const saved = linesFile ? savedLines.parse(JSON.parse(readFileSync(linesFile, "utf8"))) : null
  const courseId = saved?.course ?? option("--course")
  const moduleId = saved?.module ?? option("--module")
  if (!courseId || !moduleId) throw new Error("give --course <id> and --module <id>, or --lines <json>")

  const { data, error } = await db.from("study_courses").select("title, business_id").eq("id", courseId).maybeSingle()
  if (error) throw new Error(`could not read the course: ${error.message}`)
  if (!data) throw new Error(`no course ${courseId}`)
  const { title, business_id: businessId } = data as { title: string; business_id: string }
  // The core is typed against functions/'s own copy of supabase-js; the client is the same at runtime.
  const client = db as unknown as Parameters<typeof loadPassages>[0]
  const passages = await loadPassages(client, { businessId, courseId, moduleId })
  if (!passages.length) throw new Error(`module ${moduleId} has no passages in this course`)
  const source_hash = sourceHash(passages.map((p) => p.id))
  if (saved && saved.source_hash !== source_hash) {
    throw new Error("the module's passages have changed since these lines were written; write them again")
  }

  const usd = saved
    ? estimateCheck(saved, passages)
    : estimateGenerationCost({ passageWords: wordsIn(passages), outputTokens: MODULE_TOKENS }).usd
  const name = `${title}: ${passages[0].module_title}`
  console.log(`[study:check-lines] ${name}`)
  console.log(`  ${passages.length} passages, ${wordsIn(passages)} words`)
  console.log(`  ${saved ? "checking only" : "writing and checking"}: ${costLabel(usd)} ($${usd.toFixed(4)})`)
  if (!argv.includes("--spend")) {
    console.log("  nothing spent. Add --out <folder> --spend to run it.")
    return
  }
  const dir = option("--out")
  if (!dir) throw new Error("--spend needs --out <folder> for the results")
  mkdirSync(dir, { recursive: true }) // before anything is spent

  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const linesPath = linesFile ?? join(dir, `lines-${stamp}.json`)
  const batches: CheckedBatch[] = []
  const onBatch = (b: CheckedBatch) => void batches.push(b)
  // Saved at once: if the check then fails, what the writing cost is not lost.
  const onWritten = (sections: SavedLines["sections"]) => {
    const file: SavedLines = { course: courseId, module: moduleId, source_hash, sections }
    writeFileSync(linesPath, JSON.stringify(file, null, 2))
    console.log(`  written lines: ${linesPath}`)
  }
  try {
    const out = saved
      ? await checkWrittenLines(saved.sections, passages, undefined, onBatch)
      : await writeCitedLines({
          passages,
          instruction: MODULE_INSTRUCTION,
          sections: MODULE_SECTIONS,
          maxTokens: MAX_TOKENS,
          watch: { onWritten, onBatch },
        })
    const reportPath = join(dir, `check-${stamp}.md`)
    writeFileSync(reportPath, report(name, out, batches, passages))
    const kept = out.sections.reduce((n, s) => n + s.lines.length, 0)
    console.log(`  ${kept} kept, ${out.droppedLines.length} left out, cost $${out.costUsd.toFixed(5)}`)
    console.log(`  report: ${reportPath}`)
  } catch (err) {
    console.error(`  failed after spending $${costOfError(err).toFixed(5)}`)
    throw err
  }
}

// pathToFileURL, because the checkout's folder has spaces in its name (as in import-ghl-contacts.ts).
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
