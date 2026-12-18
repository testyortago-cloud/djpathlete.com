// scripts/study-generate-local.ts — DEV CLONE ONLY. Writes a course's overview, report or audio, or a topic's page, through the SAME
// core the deployed studyGenerateTask runs. On the dev clone the generate route starts a run but never enqueues it (the deployed task
// reads production), so this is how one gets written on dev.
//
//   npm run study:generate-local -- --course <id>           prints the cost and stops. Spends and writes nothing.
//   npm run study:generate-local -- --course <id> --spend   SPENDS AI CREDIT: writes the run the course page
//                                                           started, or starts one (carrying on a failed one)
//   Add --kind report or --kind audio for those. Without it, the overview.
//   npm run study:generate-local -- --topic <id> [--spend]   the same for a topic's page, from all its business's courses
// The audio's files go in the same bucket as the course's own files, which dev shares with production: only under
// study/<business>/<course>/audio/ of the course named here.
import { config as loadEnv } from "dotenv"
loadEnv({ path: ".env.local", quiet: true })

import { generateWriteUp } from "../functions/src/study/generate-write-up"
import { initStudyStorageForScript } from "../functions/src/study/output"
import { claimStudyOutput, getStudyOutput, getStudyTopicOutput } from "../lib/db/study-outputs"
import { REPORT_FIRST } from "../lib/study/audio-view"
import { loadWriteUpPlan } from "../lib/study/report-plan"
import { estimateTopic, loadTopicPlan } from "../lib/study/topic-plan"
import { studyGenerateQuerySchema } from "../lib/validators/study"
import { devCloneDb } from "./lib/study-dev-clone"

const option = (name: string) => {
  const at = process.argv.indexOf(name)
  return at === -1 ? undefined : process.argv[at + 1]
}

/** What is to be written, whichever kind: its row as it is, its cost, and how to start it. */
async function courseJob(businessId: string, courseId: string) {
  const { kind } = studyGenerateQuerySchema.parse({
    kind: process.argv.includes("--kind") ? option("--kind") : "overview",
  })
  const { parts, unreadFiles, estimate } = await loadWriteUpPlan(kind, businessId, courseId)
  const read = () => getStudyOutput(businessId, courseId, kind)
  const before = await read()
  const draft = draftOf(before)
  return {
    kind,
    read,
    before,
    resumes: draft !== null,
    estimate: estimate(draft),
    size: `${parts.length} ${kind === "overview" ? "module" : "chapter"}(s), ${parts.reduce((n, p) => n + p.words, 0)} words, ${unreadFiles} unread file(s)`,
    nothing: parts.length ? null : kind === "audio" ? REPORT_FIRST : "none of this course's files have been read yet",
    claim: (mode: "new" | "resume") => claimStudyOutput(businessId, { courseId, kind, mode, userId: null }),
  }
}

async function topicJob(businessId: string, topicId: string) {
  const plan = await loadTopicPlan(businessId)
  const read = () => getStudyTopicOutput(businessId, topicId)
  const before = await read()
  const draft = draftOf(before)
  return {
    kind: "topic" as const,
    read,
    before,
    resumes: draft !== null,
    estimate: estimateTopic(plan, draft),
    size: `${plan.courses.length} course(s), up to ${plan.passages} passages and ${plan.chars} characters, ${plan.unreadFiles} unread file(s)`,
    nothing: plan.courses.length ? null : "none of this business's files have been read yet",
    claim: (mode: "new" | "resume") => claimStudyOutput(businessId, { topicId, kind: "topic", mode, userId: null }),
  }
}

/** A failed run with something saved is carried on; a queued one cleared or kept its draft when it was started. */
const draftOf = <D>(before: { status: string; draft: D | null } | null) =>
  before?.status === "failed" || before?.status === "queued" ? before.draft : null

async function main() {
  const db = devCloneDb()
  const [courseId, topicId] = [option("--course"), option("--topic")]
  const id = courseId ?? topicId
  if (!id || (courseId && topicId)) throw new Error("give --course <id> or --topic <id>")

  const { data, error } = await db
    .from(topicId ? "study_topics" : "study_courses")
    .select("title, business_id")
    .eq("id", id)
    .maybeSingle()
  if (error) throw new Error(`could not read it: ${error.message}`)
  if (!data) throw new Error(`no ${topicId ? "topic" : "course"} ${id}`)
  const { title, business_id: businessId } = data as { title: string; business_id: string }

  const job = await (topicId ? topicJob(businessId, id) : courseJob(businessId, id))
  const { kind, before } = job
  console.log(`[study:generate-local] ${title}: ${kind}`)
  console.log(`  ${job.size}`)
  console.log(`  estimated cost: ${job.estimate.label} ($${job.estimate.usd.toFixed(4)})`)
  if (job.nothing) throw new Error(job.nothing)
  if (!process.argv.includes("--spend")) {
    console.log("  nothing written and nothing spent. Add --spend to write it.")
    return
  }

  if (kind === "audio") {
    const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_KEY
    const bucket = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
    if (!serviceAccount || !bucket) {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_KEY and NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET must be set in .env.local")
    }
    initStudyStorageForScript(serviceAccount, bucket)
  }

  const run =
    before?.status === "queued"
      ? { id: before.id, runToken: before.run_token }
      : await job.claim(job.resumes ? "resume" : "new")
  if (!run) throw new Error(`the ${kind} is already being written`)
  // The core is typed against functions/'s own copy of supabase-js; the client is the same at runtime.
  const client = db as unknown as Parameters<typeof generateWriteUp>[0]
  const outcome = await generateWriteUp(client, { businessId, outputId: run.id, runToken: run.runToken })
  const after = await job.read()
  console.log(`  ${outcome}${after?.error ? `: ${after.error}` : ""}`)
  console.log(`  cost $${Number(after?.cost_usd ?? 0).toFixed(5)}, ${after?.dropped_lines ?? 0} line(s) left out`)
  if (outcome !== "ready") process.exitCode = 1
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
