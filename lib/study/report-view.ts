// lib/study/report-view.ts — a report as the Report tab and its print page show it.
import type { StudyOutput, StudySource } from "@/lib/db/study-outputs"
import {
  toSectionViews,
  toWriteUpView,
  type Made,
  type OverviewSectionView,
  type WriteUpView,
} from "@/lib/study/overview-view"

export interface ReportModuleView {
  id: string
  title: string
  /** Chapters with nothing in them are left out. In "teaching", each line is a whole paragraph. */
  chapters: { title: string; sections: OverviewSectionView[] }[]
}
export type ReportView = WriteUpView<Made & { modules: ReportModuleView[] }>

type Line = { text: string; cites: string[] }

/** Lines in a row that cite exactly the same passages, in any order, become one paragraph with those sources. */
export function toParagraphs(lines: Line[]): Line[] {
  const key = (l: Line) => [...new Set(l.cites)].sort().join()
  const out: Line[] = []
  for (const line of lines) {
    const last = out.at(-1)
    if (last && key(last) === key(line)) last.text += ` ${line.text}`
    else out.push({ ...line })
  }
  return out
}

export function toReportView(output: StudyOutput<"report">, sources: ReadonlyMap<string, StudySource>): ReportView {
  return toWriteUpView(output, (content) => ({
    modules: content.modules.map((m) => ({
      id: m.module_id ?? "none",
      title: m.title,
      chapters: m.chapters
        .map((c) => ({
          title: c.title,
          sections: toSectionViews(
            output.course_id,
            c.sections.map((s) => (s.key === "teaching" ? { ...s, lines: toParagraphs(s.lines) } : s)),
            sources,
          ),
        }))
        .filter((c) => c.sections.length > 0),
    })),
  }))
}
