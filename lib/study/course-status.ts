// lib/study/course-status.ts — one word for a whole course, from its files' statuses. Pure; the library list and
// the course page share it.
import type { StudyFileStatus } from "@/lib/db/study-files"
import type { StudyFileKind } from "@/lib/validators/study"
import type { DataTableBadgeTone } from "@/components/ui/data-table"

export type CourseStatus = { label: string; tone: DataTableBadgeTone }

/**
 * A file still on its way to being read: what "not read yet" counts, on a write-up, in Ask and in Search. A failed or
 * unreadable file is not waiting for anything, so it is not counted. Nor is an upload that stopped (uploadStopped): it
 * is never going to be read, and its row already says "Upload stopped". TWIN of the list in countUnreadFiles,
 * functions/src/study/run-write-up.ts.
 */
export const isWaitingToBeRead = (f: { status: StudyFileStatus; created_at?: string }, now = Date.now()) =>
  (f.status === "uploading" && !uploadStopped(f, now)) || f.status === "uploaded" || f.status === "processing"

/**
 * An upload this old that never finished is not going to: the tab was closed, or the phone killed it. Not shorter: a
 * 3 GB video on a slow line can take over an hour, and in a batch the page is drawn again while it is still going, so
 * a live upload would read "Delete it". The same 6 hours as STUDY_NEVER_STARTED_MS in functions/src/study/reap-stale.ts.
 */
export const UPLOAD_STOPPED_MS = 6 * 60 * 60_000
/** Shown on the file's row, after its "Upload stopped" badge. */
export const UPLOAD_STOPPED = "Delete it and add the file again."

/**
 * A file whose upload died: still "uploading" 6 hours after its row was made. No server clears it, so without this it
 * would say "Uploading" for ever. `now` is the server's clock when the page is made.
 */
export const uploadStopped = (f: { status: StudyFileStatus; created_at?: string }, now = Date.now()) =>
  f.status === "uploading" && !!f.created_at && now - Date.parse(f.created_at) > UPLOAD_STOPPED_MS

/**
 * A Loom with no transcript yet: nothing reads it until Darren pastes one, and "Read files" skips it
 * (processRefusal in lib/study/start-processing.ts), so "Waiting to be read" would wait for ever.
 */
export const needsTranscript = (f: { status: StudyFileStatus; kind: StudyFileKind }) =>
  f.kind === "loom" && f.status === "uploaded"

/** A file Darren has to do something about: read it, paste its transcript, try it again or add it again. */
export const fileNeedsHim = (f: { status: StudyFileStatus; upload_stopped: boolean }) =>
  f.upload_stopped || f.status === "uploaded" || f.status === "failed" || f.status === "unreadable"

export function courseStatus(
  files: { status: StudyFileStatus; kind: StudyFileKind; created_at?: string }[],
  now = Date.now(),
): CourseStatus {
  if (files.some((f) => f.status === "failed" || f.status === "unreadable" || uploadStopped(f, now)))
    return { label: "Needs a look", tone: "danger" }
  if (files.length === 0) return { label: "No files yet", tone: "neutral" }
  if (files.every((f) => f.status === "ready")) return { label: "Ready", tone: "success" }
  if (files.some((f) => f.status === "processing")) return { label: "Reading…", tone: "info" }
  const unread = files.filter((f) => f.status !== "ready")
  if (unread.every(needsTranscript))
    return { label: unread.length === 1 ? "Needs a transcript" : "Needs transcripts", tone: "warning" }
  return { label: "Waiting to be read", tone: "info" }
}
