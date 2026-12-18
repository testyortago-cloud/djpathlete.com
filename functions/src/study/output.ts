// functions/src/study/output.ts — where a reader puts what it read. The folder study/<biz>/<course>/<file>/ holds
// pages.json and pages/<n>.webp. P2.3 (chunks and search) and the source viewer read pages.json, so its shape is
// a contract: change it only with a new `version`.
import { cert, getApps, initializeApp } from "firebase-admin/app"
import { getStorage } from "firebase-admin/storage"
import type { StudyFileRow } from "./process-file.js"

export interface StudyPage {
  n: number
  text: string
  /** Relative to the file's folder ("pages/1.webp"), or null when there is no picture. */
  image: string | null
  readBy: "text" | "vision"
}

export interface StudySegment {
  start: number
  end: number
  text: string
}

export interface StudyPagesJson {
  version: 1
  fileId: string
  kind: "pdf" | "document" | "image" | "loom" | "video"
  /** PDF pages, or the one page of an image. Empty for a document, a Loom and a video. */
  pages: StudyPage[]
  /** A document, split at its headings. */
  sections?: { heading: string; text: string }[]
  /**
   * A Loom's pasted transcript, one entry per timed line, in seconds. `end` is the next line's start (the last line
   * gets start + 10). Optional and additive (P2.5), so still version 1. A video's lines are what was heard in it.
   */
  segments?: StudySegment[]
  /**
   * A video's pictures (P2.4), written by its second stage (video-frames.ts): `count` files at frames/<seconds>.webp,
   * one every `everySeconds`, from 0. Absent until that stage has run. Optional and additive, so still version 1.
   */
  frames?: { count: number; everySeconds: number }
  /** The plain reason a video has no pictures. Its transcript is still good. */
  framesError?: string
  costUsd: number
  /** The vision model used, or null when none was called. */
  model: string | null
  /**
   * What cutting it into passages cost (embeddings + body-area tags), written by indexStudyFile (P2.3). Optional and
   * additive, so still version 1: a file read before P2.3, and not yet indexed, has none.
   */
  indexCostUsd?: number
}

export const studyBucket = () => getStorage().bucket()

/**
 * For scripts/study-process-local.ts only. Inside a deployed function index.ts has already initialised firebase-admin;
 * a script running this code loads functions/'s OWN copy of firebase-admin, which nothing else initialises.
 */
export function initStudyStorageForScript(serviceAccountJson: string, bucket: string): void {
  if (!getApps().length) initializeApp({ credential: cert(JSON.parse(serviceAccountJson)), storageBucket: bucket })
}

export const studyFileDir = (file: Pick<StudyFileRow, "business_id" | "course_id" | "id">) =>
  `study/${file.business_id}/${file.course_id}/${file.id}`

/** A re-read starts clean, so a shorter re-upload leaves no stale page pictures behind. */
export async function clearStudyPages(dir: string): Promise<void> {
  await studyBucket().deleteFiles({ prefix: `${dir}/pages/` })
}

export async function savePageImage(dir: string, n: number, webp: Buffer): Promise<string> {
  const rel = `pages/${n}.webp`
  await studyBucket().file(`${dir}/${rel}`).save(webp, { contentType: "image/webp", resumable: false })
  return rel
}

export async function savePagesJson(dir: string, doc: StudyPagesJson): Promise<void> {
  await studyBucket()
    .file(`${dir}/pages.json`)
    .save(JSON.stringify(doc), { contentType: "application/json", resumable: false })
}

/** True when this reading's pictures are saved. A new reading rewrites pages.json without `frames`. */
export async function hasFrames(dir: string): Promise<boolean> {
  const [bytes] = await studyBucket().file(`${dir}/pages.json`).download()
  return !!(JSON.parse(bytes.toString("utf8")) as StudyPagesJson).frames
}

/**
 * Adds to a pages.json that is already there, only if nobody else has written or deleted it since it was read here:
 * the save is tied to the object's generation. False when it is gone or was replaced, and nothing was written.
 */
export async function patchPagesJson(dir: string, patch: Partial<StudyPagesJson>): Promise<boolean> {
  const path = `${dir}/pages.json`
  try {
    const [meta] = await studyBucket().file(path).getMetadata()
    const generation = Number(meta.generation)
    const [bytes] = await studyBucket().file(path, { generation }).download()
    const doc = { ...(JSON.parse(bytes.toString("utf8")) as StudyPagesJson), ...patch }
    await studyBucket()
      .file(path)
      .save(JSON.stringify(doc), {
        contentType: "application/json",
        resumable: false,
        preconditionOpts: { ifGenerationMatch: generation },
      })
    return true
  } catch (err) {
    const code = Number((err as { code?: unknown }).code)
    if (code === 404 || code === 412) return false
    throw err
  }
}

export function sourcePath(file: StudyFileRow): string {
  if (!file.storage_path) throw new Error(`[study] file ${file.id} has no storage_path`)
  return file.storage_path
}

export const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length
