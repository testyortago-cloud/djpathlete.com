// scripts/study-measure-areas.ts — how well Haiku sorts passages under an area (tag-own-areas.ts), on the passages of the
// DEV clone. Reads only. For one of the eight it compares with the tags made when the files were read; for any other name
// it prints what it found. With --reference, a file of { texts, truth: { label: places } }, it says how much was right.
// Costs about a cent for 250 passages, however many areas.
//
//   npx tsx scripts/study-measure-areas.ts Shoulder "Calf and shin" "Rib cage"
//   npx tsx scripts/study-measure-areas.ts --reference <json> "Calf and shin" "Rib cage"
import { config } from "dotenv"
config({ path: ".env.local", quiet: true })
import { readFileSync } from "node:fs"
import { STUDY_BODY_AREAS } from "@/lib/study/body-areas"
import { estimateArea } from "@/lib/study/tag-area"
import { tagOwnAreas } from "@/lib/study/tag-own-areas"
import { devCloneDb } from "./lib/study-dev-clone"

const TRAILHEAD = "82d5b238-1653-4a04-9d2d-2f65e5a8c225"

async function load(reference?: string): Promise<{ texts: string[]; truth: Record<string, number[]> }> {
  if (reference) return JSON.parse(readFileSync(reference, "utf8"))
  const { data, error } = await devCloneDb()
    .from("study_chunks")
    .select("text, body_areas")
    .eq("business_id", process.env.STUDY_BUSINESS ?? TRAILHEAD)
    .order("file_id")
    .order("position")
    .limit(1000)
  if (error) throw new Error(error.message)
  const tagged = (code: string) => data.flatMap((p, i) => (p.body_areas.includes(code) ? [i] : []))
  return {
    texts: data.map((p) => p.text),
    truth: Object.fromEntries(STUDY_BODY_AREAS.map((a) => [a.label, tagged(a.code)])),
  }
}

async function main() {
  const args = process.argv.slice(2)
  const reference = args[0] === "--reference" ? args.splice(0, 2)[1] : undefined
  const { texts, truth } = await load(reference)
  const started = Date.now()
  const { found, unread, costUsd } = await tagOwnAreas(texts, args)
  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  const { usd } = estimateArea(texts)
  console.log(
    `${texts.length} passages, $${costUsd.toFixed(4)} (estimate $${usd.toFixed(4)}), ${seconds} s, ${unread} unread`,
  )
  args.forEach((label, n) => {
    const real = new Set(truth[label])
    const both = found[n].filter((i) => real.has(i)).length
    const share = (all: number) => (all ? (both / all).toFixed(2) : "-")
    console.log(`\n${label}: ${found[n].length} found`)
    if (truth[label]) console.log(`  of ${real.size}: right ${share(found[n].length)}, caught ${share(real.size)}`)
    else found[n].slice(0, 8).forEach((i) => console.log(`  [${i}] ${texts[i].slice(0, 120).replace(/\s+/g, " ")}`))
  })
}
void main()
