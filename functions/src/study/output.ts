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
  kind: "pdf" | "document" | "image" | "loom"
  /** PDF pages, or the one page of an image. Empty for a document and a Loom. */
  pages: StudyPage[]
  /** A document, split at its headings. */
  sections?: { heading: string; text: string }[]
  /**
   * A Loom's pasted transcript, one entry per timed line, in seconds. `end` is the next line's start (the last line
   * gets start + 10). Optional and additive (P2.5), so still version 1.
   */
  segments?: StudySegment[]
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

export function sourcePath(file: StudyFileRow): string {
  if (!file.storage_path) throw new Error(`[study] file ${file.id} has no storage_path`)
  return file.storage_path
}

export const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length
