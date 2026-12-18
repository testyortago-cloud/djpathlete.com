// lib/study/overview-view.ts — the part of an overview's row the course page shows, with each cited passage turned
// into a link. The draft, the cost and the run's key never leave the server.
import type { StudyOutput, StudySource } from "@/lib/db/study-outputs"
import { formatLoomTime } from "@/lib/study/loom"
import type { OverviewContent } from "@/lib/study/overview-plan"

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
interface OverviewSectionView {
  key: string
  lines: { text: string; sources: OverviewSource[] }[]
}
export interface OverviewView {
  state: "writing" | "failed" | "ready"
  /** Why the last run failed, in plain words. */
  reason: string | null
  /** The last finished overview. Empty sections are left out. */
  finished: {
    /** e.g. 18 Dec 2026. Written here, on the server, so the browser shows the same day. */
    madeOn: string
    droppedLines: number
    unreadFiles: number
    course: OverviewSectionView[]
    modules: { id: string; title: string; sections: OverviewSectionView[] }[]
  } | null
}

// As the library's "Updated" column.
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })

export const SOURCE_REMOVED = "Source removed"

type Sections = OverviewContent["modules"][number]["sections"]

/** Every passage the finished overview cites. */
export function citedIds(content: OverviewContent | null): string[] {
  const parts = content ? [...content.modules, ...(content.course ? [content.course] : [])] : []
  return parts
    .flatMap((p) => p.sections)
    .flatMap((s) => s.lines)
    .flatMap((l) => l.cites)
}

function toSource(courseId: string, source: StudySource | undefined): OverviewSource {
  if (!source) return { label: SOURCE_REMOVED, href: null, pictureUrl: null }
  const { fileId, fileName, page, seconds } = source
  const pictureUrl = source.pictureOf && `/api/admin/study/passages/${source.pictureOf}/picture`
  const href = `/admin/study/courses/${courseId}/files/${fileId}`
  if (page !== null) return { label: `${fileName}, page ${page}`, href: `${href}?page=${page}`, pictureUrl }
  if (seconds !== null) {
    return { label: `${fileName}, ${formatLoomTime(seconds)}`, href: `${href}?t=${Math.floor(seconds)}`, pictureUrl }
  }
  return { label: fileName, href, pictureUrl }
}

export function toOverviewView(output: StudyOutput, sources: ReadonlyMap<string, StudySource>): OverviewView {
  const view = (sections: Sections): OverviewSectionView[] =>
    sections
      .filter((s) => s.lines.length > 0)
      .map((s) => ({
        key: s.key,
        lines: s.lines.map((l) => {
          // Two passages of one page are one link, with the picture of the first that has one.
          const links = new Map<string, OverviewSource>()
          for (const id of l.cites) {
            const link = toSource(output.course_id, sources.get(id))
            const key = link.label + link.href
            if (!links.get(key)?.pictureUrl) links.set(key, link)
          }
          return { text: l.text, sources: [...links.values()] }
        }),
      }))
  const { content } = output
  return {
    state: output.status === "ready" || output.status === "failed" ? output.status : "writing",
    reason: output.status === "failed" ? output.error : null,
    finished: content && {
      madeOn: day.format(new Date(output.generated_at ?? output.updated_at)),
      // Counted from the finished overview itself: the row's dropped_lines belongs to the latest run.
      droppedLines: content.modules.reduce((n, m) => n + m.dropped, content.course?.dropped ?? 0),
      unreadFiles: content.unread_files,
      course: view(content.course?.sections ?? []),
      modules: content.modules.map((m) => ({
        id: m.module_id ?? "none",
        title: m.title,
        sections: view(m.sections),
      })),
    },
  }
}
