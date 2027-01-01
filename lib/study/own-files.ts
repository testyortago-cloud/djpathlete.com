// lib/study/own-files.ts — which files he has already, so that the upload box can say so before one is added again. Pure:
// the pages make the list, the browser looks a file up in it.
import type { StudyFile } from "@/lib/db/study-files"

/** The course that each file is in, by fileKey. */
export type OwnFiles = Record<string, string>

/**
 * The same file, as far as can be told without opening it: the same name and size. A Loom is its video, whichever of
 * its links was pasted: they differ in what is around the id.
 */
export function fileKey(file: { name: string; size: number | null } | { url: string }): string {
  if (!("url" in file)) return `${file.name.trim().normalize().toLowerCase()} ${file.size}`
  const path = file.url.replace(/[?#].*/, "")
  return `loom ${/[0-9a-f]{32}(?=\/|$)/i.exec(path)?.[0] ?? path.split(/\/(?:share|embed)\//).pop()}`
}

/** An upload that never finished is not here: what to do with that one is to add it again. */
export const ownFiles = (
  files: Pick<StudyFile, "course_id" | "original_name" | "size_bytes" | "source_url" | "status">[],
  courses: { id: string; title: string }[],
): OwnFiles =>
  Object.fromEntries(
    files
      .filter((f) => f.status !== "uploading")
      .map((f) => [
        fileKey(f.source_url ? { url: f.source_url } : { name: f.original_name, size: f.size_bytes }),
        courses.find((c) => c.id === f.course_id)?.title ?? "",
      ]),
  )
