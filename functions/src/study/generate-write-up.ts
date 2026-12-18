// functions/src/study/generate-write-up.ts — runs whichever write-up a study_outputs row is for. The Cloud Tasks function
// (studyGenerateTask) and the dev-clone runner (scripts/study-generate-local.ts) both call this with their own client.
import type { SupabaseClient } from "@supabase/supabase-js"
import { generateAudio } from "./generate-audio.js"
import { generateOverview } from "./generate-overview.js"
import { generateReport } from "./generate-report.js"
import { generateTopic } from "./generate-topic.js"
import type { StudyRun, WriteUpOutcome } from "./run-write-up.js"

export async function generateWriteUp(supabase: SupabaseClient, run: StudyRun): Promise<WriteUpOutcome> {
  const { data, error } = await supabase
    .from("study_outputs")
    .select("kind")
    .eq("business_id", run.businessId)
    .eq("id", run.outputId)
  if (error) throw new Error(`[study] could not read write-up ${run.outputId}: ${error.message}`)
  const kind = (data?.[0] as { kind: string } | undefined)?.kind
  if (kind === "overview") return generateOverview(supabase, run)
  if (kind === "report") return generateReport(supabase, run)
  if (kind === "audio") return generateAudio(supabase, run)
  if (kind === "topic") return generateTopic(supabase, run)
  console.error(`[study] write-up ${run.outputId} is ${kind ? `of kind "${kind}", which nothing writes` : "gone"}`)
  return "skipped"
}
