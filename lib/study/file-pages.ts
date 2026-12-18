// lib/study/file-pages.ts — what a read file looks like in the source viewer. Reads the pages.json the readers wrote
// (functions/src/study/output.ts holds the writer's copy of this shape; functions/ cannot import lib/) and signs a
// short-lived URL for each page picture. Used by the pages route and the viewer page, so both say the same thing.
import { getAdminStorage } from "@/lib/firebase-admin"
import type { StudyFile } from "@/lib/db/study-files"

/** The parts of pages.json (version 1) the viewer reads. */
interface PagesJson {
  pages: { n: number; text: string; image: string | null; readBy: "text" | "vision" }[]
  sections?: { heading: string; text: string }[]
  /** The timed transcript lines of a Loom or a video, in seconds. */
  segments?: StudySegment[]
  /** The plain reason a video has no pictures. */
  framesError?: string
}

export interface StudySegment {
  start: number
  end: number
  text: string
}

export interface StudyViewerPage {
  n: number
  text: string
  imageUrl: string | null
  readBy: "text" | "vision"
}

export interface StudyFilePages {
  file: Pick<StudyFile, "id" | "original_name" | "kind" | "status" | "page_count" | "source_url">
  pages: StudyViewerPage[]
  sections: { heading: string; text: string }[]
  segments: StudySegment[]
  /** Only for a video: a signed address to play it from. */
  videoUrl?: string
  framesError?: string
}

export const SIGNED_URL_MS = 60 * 60 * 1000
/** A player asks for more as it plays, so the address must outlive a 4-hour video, or a course's audio, and some pauses. */
export const PLAY_URL_MS = 8 * 60 * 60 * 1000

/** The file's pages, or null when it has not been read yet (no pages.json). The caller has checked the tenant. */
export async function loadStudyFilePages(file: StudyFile): Promise<StudyFilePages | null> {
  // Built from the row's own business and course, never from anything the request supplied.
  const dir = `study/${file.business_id}/${file.course_id}/${file.id}`
  const bucket = getAdminStorage().bucket()
  const json = bucket.file(`${dir}/pages.json`)
  const [exists] = await json.exists()
  if (!exists) return null
  const [bytes] = await json.download()
  const doc = JSON.parse(bytes.toString("utf8")) as PagesJson

  const expires = Date.now() + SIGNED_URL_MS
  const pages = await Promise.all(
    doc.pages.map(async (p) => ({
      n: p.n,
      text: p.text,
      imageUrl: p.image
        ? (await bucket.file(`${dir}/${p.image}`).getSignedUrl({ version: "v4", action: "read", expires }))[0]
        : null,
      readBy: p.readBy,
    })),
  )
  const videoUrl =
    file.kind === "video" && file.storage_path
      ? (
          await bucket
            .file(file.storage_path)
            .getSignedUrl({ version: "v4", action: "read", expires: Date.now() + PLAY_URL_MS })
        )[0]
      : undefined
  const { id, original_name, kind, status, page_count, source_url } = file
  return {
    file: { id, original_name, kind, status, page_count, source_url },
    pages,
    sections: doc.sections ?? [],
    segments: doc.segments ?? [],
    ...(videoUrl ? { videoUrl } : {}),
    ...(doc.framesError ? { framesError: doc.framesError } : {}),
  }
}
