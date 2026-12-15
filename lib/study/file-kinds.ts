// lib/study/file-kinds.ts — which files the Study library accepts. Pure: the browser uploader imports this too,
// so nothing server-side may be imported here.
export const STUDY_MAX_UPLOAD_BYTES = 200 * 1024 * 1024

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
  heic: "image",
  gif: "image",
  mp4: "video",
  mov: "video",
  m4v: "video",
  webm: "video",
}

const SLIDES = new Set(["ppt", "pptx", "key"])

// contentType is accepted so callers can pass it, but the extension decides: browsers report empty or generic
// types for .heic, .md and .mov.
export function classifyStudyFile(
  filename: string,
  _contentType?: string,
): { ok: true; kind: StudyUploadKind } | { ok: false; reason: string } {
  const dot = filename.lastIndexOf(".")
  const ext = dot === -1 ? "" : filename.slice(dot + 1).toLowerCase()
  if (SLIDES.has(ext)) {
    return { ok: false, reason: "Slides can't be read directly. Save it as a PDF first, then upload the PDF." }
  }
  const kind = BY_EXTENSION[ext]
  return kind ? { ok: true, kind } : { ok: false, reason: "This type of file isn't supported yet." }
}
