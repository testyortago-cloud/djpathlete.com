// lib/study/file-kinds.ts — which files the Study library accepts. Pure: the browser uploader imports this too,
// so nothing server-side may be imported here.
export const STUDY_MAX_UPLOAD_BYTES = 200 * 1024 * 1024
export const STUDY_MAX_VIDEO_BYTES = 5 * 1024 * 1024 * 1024
/** Anything bigger is sent in pieces that survive a dropped connection (lib/study/video-upload.ts). */
export const STUDY_RESUMABLE_OVER_BYTES = 100 * 1024 * 1024
/** TWIN of MAX_VIDEO_SECONDS in functions/src/study/video-source.ts, which checks again when the video is read. */
export const STUDY_MAX_VIDEO_SECONDS = 4 * 60 * 60

export type StudyUploadKind = "pdf" | "document" | "image" | "video"

const BY_EXTENSION: Record<string, StudyUploadKind> = {
  pdf: "pdf",
  docx: "document",
  doc: "document",
  txt: "document",
  md: "document",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  mp4: "video",
  mov: "video",
  m4v: "video",
  webm: "video",
}

const SLIDES = new Set(["ppt", "pptx", "key"])
/** What an iPhone saves its photos as. The reader (sharp, in functions/src/study/read-image.ts) can't open them. */
const IPHONE_PHOTOS = new Set(["heic", "heif"])

// contentType is accepted so callers can pass it, but the extension decides: browsers report empty or generic
// types for .md and .mov.
export function classifyStudyFile(
  filename: string,
  _contentType?: string,
): { ok: true; kind: StudyUploadKind } | { ok: false; reason: string } {
  const dot = filename.lastIndexOf(".")
  const ext = dot === -1 ? "" : filename.slice(dot + 1).toLowerCase()
  if (SLIDES.has(ext)) {
    return { ok: false, reason: "Slides can't be read directly. Save it as a PDF first, then upload the PDF." }
  }
  if (IPHONE_PHOTOS.has(ext)) {
    return {
      ok: false,
      reason: "Study can't read this kind of iPhone photo. Take a screenshot of it, or save it as a JPG, and add that.",
    }
  }
  const kind = BY_EXTENSION[ext]
  return kind
    ? { ok: true, kind }
    : { ok: false, reason: "Study can't read this kind of file. If you can, save it as a PDF and add that." }
}

/** Why a file of this size can't be added; null when it can. */
export function studySizeRefusal(kind: StudyUploadKind, bytes: number): string | null {
  if (kind === "video") {
    return bytes > STUDY_MAX_VIDEO_BYTES ? "This video is over 5 GB. Cut it into parts, then add them." : null
  }
  return bytes > STUDY_MAX_UPLOAD_BYTES ? "This file is over 200 MB. Split it into parts, then add them." : null
}

/** Why a video of this length can't be added; null when it can, or when the length is not known. */
export function studyLengthRefusal(seconds: number | null | undefined): string | null {
  // Whole seconds: a 4-hour video often says 4:00:00.04.
  return seconds != null && Math.floor(seconds) > STUDY_MAX_VIDEO_SECONDS
    ? "This video is over 4 hours. Cut it into parts, then add them."
    : null
}
