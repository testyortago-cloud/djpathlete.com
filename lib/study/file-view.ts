// lib/study/file-view.ts — the part of a study_files row the course page shows. The page hands only this to the
// browser, so storage paths and other internals never leave the server. A Loom's source_url is its public share
// link, shown as "Open in Loom".
import type { StudyFile } from "@/lib/db/study-files"
import { uploadStopped } from "@/lib/study/course-status"

export type StudyFileView = Pick<
  StudyFile,
  "id" | "module_id" | "lesson_id" | "kind" | "original_name" | "size_bytes" | "status" | "status_reason" | "source_url"
> & {
  /** Still "uploading" an hour after it was added: the upload died (course-status.ts). Worked out on the server. */
  upload_stopped: boolean
}

export function toStudyFileView(f: StudyFile, now = Date.now()): StudyFileView {
  const { id, module_id, lesson_id, kind, original_name, size_bytes, status, status_reason, source_url } = f
  return {
    id,
    module_id,
    lesson_id,
    kind,
    original_name,
    size_bytes,
    status,
    status_reason,
    source_url,
    upload_stopped: uploadStopped(f, now),
  }
}
