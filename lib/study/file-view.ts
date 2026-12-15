// lib/study/file-view.ts — the part of a study_files row the course page shows. The page hands only this to the
// browser, so storage paths and other internals never leave the server.
import type { StudyFile } from "@/lib/db/study-files"

export type StudyFileView = Pick<
  StudyFile,
  "id" | "module_id" | "lesson_id" | "kind" | "original_name" | "size_bytes" | "status" | "status_reason"
>

export function toStudyFileView(f: StudyFile): StudyFileView {
  const { id, module_id, lesson_id, kind, original_name, size_bytes, status, status_reason } = f
  return { id, module_id, lesson_id, kind, original_name, size_bytes, status, status_reason }
}
