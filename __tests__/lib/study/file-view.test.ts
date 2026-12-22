// @vitest-environment node
import { describe, it, expect } from "vitest"
import { toStudyFileView } from "@/lib/study/file-view"
import type { StudyFile } from "@/lib/db/study-files"

describe("toStudyFileView", () => {
  it("keeps what the course page shows and drops the storage path", () => {
    const row: StudyFile = {
      id: "f1",
      business_id: "b",
      course_id: "c",
      module_id: "m",
      lesson_id: null,
      kind: "pdf",
      original_name: "a.pdf",
      mime: "application/pdf",
      size_bytes: 10,
      storage_path: "study/b/c/f1-a.pdf",
      source_url: null,
      page_count: 3,
      duration_seconds: null,
      status: "failed",
      status_reason: "Damaged",
      processed_at: null,
      processing_queued_at: null,
      processing_started_at: null,
      created_at: "2026-12-15T00:00:00Z",
    }
    expect(toStudyFileView(row)).toEqual({
      id: "f1",
      module_id: "m",
      lesson_id: null,
      kind: "pdf",
      original_name: "a.pdf",
      size_bytes: 10,
      status: "failed",
      status_reason: "Damaged",
      source_url: null,
      upload_stopped: false,
    })
  })

  it("says an upload stopped only when it is still uploading 6 hours after the row was made", () => {
    const now = Date.parse("2026-12-22T12:00:00Z")
    const uploading = (created_at: string) =>
      ({ id: "f1", status: "uploading", created_at }) as unknown as Parameters<typeof toStudyFileView>[0]
    expect(toStudyFileView(uploading("2026-12-22T05:59:00Z"), now).upload_stopped).toBe(true)
    expect(toStudyFileView(uploading("2026-12-22T06:01:00Z"), now).upload_stopped).toBe(false)
  })
})
