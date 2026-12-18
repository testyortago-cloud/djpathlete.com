// lib/study/audio-view.ts — the finished audio as the Listen tab shows it. Where the file is stays on the server.
import type { StudyOutput, StudySource } from "@/lib/db/study-outputs"
import { toLineViews, toWriteUpView, type Made, type OverviewSource, type WriteUpView } from "@/lib/study/overview-view"

/** On the tab, and in the route's refusal. TWIN of REPORT_FIRST in functions/src/study/generate-audio.ts. */
export const REPORT_FIRST = "Make the report first. The audio is made from it."

/** In the route's refusal, and by the player. */
export const MADE_AGAIN = "This audio was made again. Refresh the page to hear the new one."

export interface AudioChapterView {
  title: string
  start: number
  lines: { text: string; heading: boolean; sources: OverviewSource[] }[]
}
export interface AudioBody {
  /** Where the browser gets it: a new address for each new audio, so one made again is never mixed up with the last. */
  url: string
  seconds: number
  chapters: AudioChapterView[]
  /** The report was made again after this audio. */
  reportChanged: boolean
}
export type AudioView = WriteUpView<Made & AudioBody>

export function toAudioView(
  output: StudyOutput<"audio">,
  sources: ReadonlyMap<string, StudySource>,
  report: Pick<StudyOutput<"report">, "generated_at"> | null,
): AudioView {
  const made = encodeURIComponent(output.generated_at ?? "")
  return toWriteUpView(output, (content) => ({
    url: `/api/admin/study/courses/${output.course_id}/audio?made=${made}`,
    seconds: content.seconds,
    chapters: content.chapters.map(({ title, start_seconds, lines }) => ({
      title,
      start: start_seconds,
      lines: toLineViews(output.course_id, lines, sources).map((l, i) => ({ ...l, heading: !!lines[i].heading })),
    })),
    reportChanged: (report?.generated_at ?? null) !== content.report_generated_at,
  }))
}
