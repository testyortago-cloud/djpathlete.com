// lib/study/course-status.ts — one word for a whole course, from its files' statuses. Pure; the library list and
// the course page share it.
import type { StudyFileStatus } from "@/lib/db/study-files"
import type { DataTableBadgeTone } from "@/components/ui/data-table"

export type CourseStatus = { label: string; tone: DataTableBadgeTone }

export function courseStatus(files: { status: StudyFileStatus }[]): CourseStatus {
  if (files.some((f) => f.status === "failed" || f.status === "unreadable"))
    return { label: "Needs a look", tone: "danger" }
  if (files.length === 0) return { label: "No files yet", tone: "neutral" }
  if (files.every((f) => f.status === "ready")) return { label: "Ready", tone: "success" }
  return { label: "Waiting to be read", tone: "info" }
}
