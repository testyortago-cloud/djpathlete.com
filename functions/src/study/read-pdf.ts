// functions/src/study/read-pdf.ts — a PDF becomes one entry per page: its text, and a 1280 px WebP picture of it.
// A page with (almost) no text layer is a scan or a slide picture, so the vision model reads its picture instead.
import { randomUUID } from "node:crypto"
import { readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as mupdf from "mupdf"
import sharp from "sharp"
import { StudyReadError } from "./failure-reason.js"
import type { StudyReader } from "./process-file.js"
import { readPictureWithVision, SNAPSHOT_WIDTH } from "./read-image.js"
import {
  clearStudyPages,
  countWords,
  savePageImage,
  savePagesJson,
  sourcePath,
  studyBucket,
  studyFileDir,
  type StudyPage,
} from "./output.js"

export const DAMAGED_PDF = "This file is damaged or locked. Save it again as a normal PDF and upload it."
/** Under this many characters a page's text layer is treated as missing. */
export const MIN_PAGE_TEXT_CHARS = 20
/**
 * mupdf's memory grows about 7 MB a page even when each page is destroyed (P0.1 spike), so the document is
 * reopened every BATCH pages, and that batch's uploads finish before the next one starts.
 */
const BATCH = 25

function openPdf(bytes: Buffer): mupdf.Document {
  let doc: mupdf.Document
  try {
    doc = mupdf.Document.openDocument(bytes, "application/pdf")
  } catch (err) {
    console.error("[study] mupdf could not open the PDF", err)
    throw new StudyReadError(DAMAGED_PDF)
  }
  if (doc.needsPassword()) {
    doc.destroy()
    throw new StudyReadError(DAMAGED_PDF)
  }
  return doc
}

export const readPdf: StudyReader = async ({ file }) => {
  const dir = studyFileDir(file)
  // Streamed to disk rather than held in memory: the bytes are copied into mupdf's own heap once per batch.
  const local = join(tmpdir(), `study-${file.id}-${randomUUID()}.pdf`)
  try {
    await studyBucket().file(sourcePath(file)).download({ destination: local })
    await clearStudyPages(dir)

    const pages: StudyPage[] = []
    let costUsd = 0
    let model: string | null = null
    let pageCount = 0

    for (let start = 0; start === 0 || start < pageCount; start += BATCH) {
      const doc = openPdf(await readFile(local))
      const uploads: Promise<unknown>[] = []
      let failure: { err: unknown } | null = null
      try {
        pageCount = doc.countPages()
        for (let i = start; i < Math.min(start + BATCH, pageCount); i++) {
          const n = i + 1
          const page = doc.loadPage(i)
          let text: string
          let png: Uint8Array
          try {
            const stext = page.toStructuredText("")
            text = stext.asText().trim()
            stext.destroy()
            const [x0, , x1] = page.getBounds()
            const scale = SNAPSHOT_WIDTH / (x1 - x0)
            const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true)
            png = pix.asPNG()
            pix.destroy()
          } finally {
            page.destroy()
          }
          const pngBuf = Buffer.from(png)
          let readBy: StudyPage["readBy"] = "text"
          if (text.length < MIN_PAGE_TEXT_CHARS) {
            const seen = await readPictureWithVision(pngBuf, "image/png")
            text = seen.text
            costUsd += seen.costUsd
            model = seen.model
            readBy = "vision"
          }
          const webp = await sharp(pngBuf).webp({ quality: 80 }).toBuffer()
          uploads.push(savePageImage(dir, n, webp))
          pages.push({ n, text, image: `pages/${n}.webp`, readBy })
        }
      } catch (err) {
        failure = { err }
      } finally {
        doc.destroy()
      }
      // Every upload settles before anything is rethrown, so none is left in flight to reject unhandled.
      const settled = await Promise.allSettled(uploads)
      if (failure) throw failure.err
      const rejected = settled.find((r): r is PromiseRejectedResult => r.status === "rejected")
      if (rejected) throw rejected.reason
    }

    await savePagesJson(dir, { version: 1, fileId: file.id, kind: "pdf", pages, costUsd, model })
    return { words: pages.reduce((sum, p) => sum + countWords(p.text), 0), pageCount }
  } finally {
    await rm(local, { force: true })
  }
}
