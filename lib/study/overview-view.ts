// lib/study/overview-view.ts — the part of a write-up's row the course page shows, with each cited passage turned into a
// link. What is particular to a report is in report-view.ts. The draft, the cost and the run's key never leave the server.
import type { StudyOutput, StudySource } from "@/lib/db/study-outputs"
import { formatLoomTime } from "@/lib/study/loom"
import type { AudioContent } from "@/lib/study/audio-plan"
import type { OverviewContent, WrittenSection } from "@/lib/study/overview-plan"
import type { ReportContent } from "@/lib/study/report-plan"
import type { TopicContent } from "@/lib/study/topic-plan"

/** `href` is null for a passage that no longer exists. */
export interface OverviewSource {
  label: string
  href: string | null
  /**
   * Our own address for its picture (the slide, the photo, the video moment), never where it is stored. Two sources with
   * the same picture have the same address.
   */
  pictureUrl: string | null
}
export interface OverviewSectionView {
  key: string
  lines: { text: string; sources: OverviewSource[] }[]
}
/** What every finished write-up says about itself. */
export interface Made {
  /** e.g. 18 Dec 2026. Written here, on the server, so the browser shows the same day. */
  madeOn: string
  droppedLines: number
  unreadFiles: number
}
export interface WriteUpView<F extends Made> {
  state: "writing" | "failed" | "ready"
  /** Why the last run failed, in plain words. */
  reason: string | null
  /** The last finished one. Empty sections are left out. */
  finished: F | null
}
export type OverviewView = WriteUpView<
  Made & {
    course: OverviewSectionView[]
    modules: { id: string; title: string; sections: OverviewSectionView[] }[]
  }
>

// As the library's "Updated" column.
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })

export const SOURCE_REMOVED = "Source removed"

export type AnyContent = OverviewContent | ReportContent | AudioContent | TopicContent

/** Every part of a write-up that has lines of its own: the modules and the whole course, the chapters, or a topic's whole page. */
export function partsOf(content: AnyContent): { sections: WrittenSection[]; dropped: number }[] {
  if ("audio_path" in content)
    return content.chapters.map((c) => ({ sections: [{ key: "", lines: c.lines }], dropped: 0 }))
  if ("covered" in content) {
    const { differ, ...rest } = content.sections
    const sides = differ.flatMap((d) => d.sides)
    const sections = Object.entries({ ...rest, differ: sides }).map(([key, lines]) => ({ key, lines }))
    return [{ sections, dropped: content.dropped }]
  }
  if ("course" in content) return [...content.modules, ...(content.course ? [content.course] : [])]
  return content.modules.flatMap((m) => m.chapters)
}

/** Every passage the finished write-up cites. */
export function citedIds(content: AnyContent | null): string[] {
  return (content ? partsOf(content) : [])
    .flatMap((p) => p.sections)
    .flatMap((s) => s.lines)
    .flatMap((l) => l.cites)
}

export function toSource(source: StudySource | undefined): OverviewSource {
  if (!source) return { label: SOURCE_REMOVED, href: null, pictureUrl: null }
  const { courseId, fileId, fileName, page, seconds, until } = source
  const pictureUrl = source.pictureOf && `/api/admin/study/passages/${source.pictureOf}/picture`
  const href = `/admin/study/courses/${courseId}/files/${fileId}`
  if (page !== null) return { label: `${fileName}, page ${page}`, href: `${href}?page=${page}`, pictureUrl }
  if (seconds !== null) {
    // Not rounded: a second earlier is another line of the transcript.
    const stretch = until === null ? `?t=${seconds}` : `?t=${seconds}&to=${until}`
    return { label: `${fileName}, ${formatLoomTime(seconds)}`, href: href + stretch, pictureUrl }
  }
  return { label: fileName, href, pictureUrl }
}

/** Lines with their cited passages as links. */
export function toLineViews(
  lines: WrittenSection["lines"],
  sources: ReadonlyMap<string, StudySource>,
): OverviewSectionView["lines"] {
  return lines.map((l) => {
    // Two passages of one page are one link, with the picture of the first that has one.
    const links = new Map<string, OverviewSource>()
    for (const id of l.cites) {
      const link = toSource(sources.get(id))
      const key = link.label + link.href
      if (!links.get(key)?.pictureUrl) links.set(key, link)
    }
    return { text: l.text, sources: [...links.values()] }
  })
}

/** The sections that have lines, as links too. */
export function toSectionViews(
  sections: WrittenSection[],
  sources: ReadonlyMap<string, StudySource>,
): OverviewSectionView[] {
  return sections.filter((s) => s.lines.length > 0).map((s) => ({ key: s.key, lines: toLineViews(s.lines, sources) }))
}

/** How a run is going, and the last finished write-up as `body` shows it. */
export function toWriteUpView<C extends AnyContent, B>(
  output: Pick<StudyOutput, "status" | "error" | "generated_at" | "updated_at"> & { content: C | null },
  body: (content: C) => B,
): WriteUpView<Made & B> {
  const { content } = output
  return {
    state: output.status === "ready" || output.status === "failed" ? output.status : "writing",
    reason: output.status === "failed" ? output.error : null,
    finished: content && {
      madeOn: day.format(new Date(output.generated_at ?? output.updated_at)),
      // Counted from the finished write-up itself: the row's dropped_lines belongs to the latest run.
      droppedLines: partsOf(content).reduce((n, p) => n + p.dropped, 0),
      unreadFiles: "unread_files" in content ? content.unread_files : 0,
      ...body(content),
    },
  }
}

/**
 * What a module of a write-up is called on the page. Files in no module are stored as "Other files", which is right beside
 * modules. When they are all there is, "other" than what? They go by the course's name. Done here and not when the
 * write-up is made, so older ones read right too.
 */
export const moduleTitle = (
  m: { module_id: string | null; title: string },
  modules: readonly unknown[],
  courseTitle: string,
) => (m.module_id === null && modules.length === 1 ? courseTitle : m.title)

export function toOverviewView(
  output: StudyOutput,
  sources: ReadonlyMap<string, StudySource>,
  courseTitle: string,
): OverviewView {
  const view = (sections: WrittenSection[]) => toSectionViews(sections, sources)
  return toWriteUpView(output, (content) => ({
    course: view(content.course?.sections ?? []),
    modules: content.modules.map((m) => ({
      id: m.module_id ?? "none",
      title: moduleTitle(m, content.modules, courseTitle),
      sections: view(m.sections),
    })),
  }))
}
