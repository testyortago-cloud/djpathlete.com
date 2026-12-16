// functions/src/study/read-docx.ts — a document becomes sections split at its headings (h1 to h3). Word files go
// through mammoth; .txt and .md are read as they are, as one section. No pictures, so no pages.
import mammoth from "mammoth"
import { StudyReadError } from "./failure-reason.js"
import type { StudyReader } from "./process-file.js"
import { clearStudyPages, countWords, savePagesJson, sourcePath, studyBucket, studyFileDir } from "./output.js"

export const OLD_WORD = "Old Word files (.doc) can't be read. Save it as .docx or PDF and upload it."
export const DAMAGED_DOC = "This file is damaged. Save it again and upload it."

type Section = { heading: string; text: string }

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" }

function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>|<\/(p|h[1-6]|li|tr|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e])
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n")
}

/** Text before the first heading is a section with an empty heading. */
export function splitSections(html: string): Section[] {
  const sections: Section[] = []
  const heading = /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi
  let current: Section = { heading: "", text: "" }
  let last = 0
  for (const m of html.matchAll(heading)) {
    current.text = htmlToText(html.slice(last, m.index))
    sections.push(current)
    current = { heading: htmlToText(m[2]), text: "" }
    last = m.index + m[0].length
  }
  current.text = htmlToText(html.slice(last))
  sections.push(current)
  return sections.filter((s) => s.heading || s.text)
}

const extension = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase()

export const readDocument: StudyReader = async ({ file }) => {
  const ext = extension(file.original_name)
  if (ext === "doc") throw new StudyReadError(OLD_WORD)
  const dir = studyFileDir(file)
  const [bytes] = await studyBucket().file(sourcePath(file)).download()

  let sections: Section[]
  if (ext === "txt" || ext === "md") {
    sections = [{ heading: "", text: bytes.toString("utf8").trim() }]
  } else {
    let html: string
    try {
      html = (await mammoth.convertToHtml({ buffer: bytes })).value
    } catch (err) {
      console.error("[study] mammoth could not read the document", err)
      throw new StudyReadError(DAMAGED_DOC)
    }
    sections = splitSections(html)
  }

  // Clears any pictures a previous read of this file id left (none today; documents only ever write pages.json).
  await clearStudyPages(dir)
  await savePagesJson(dir, {
    version: 1,
    fileId: file.id,
    kind: "document",
    pages: [],
    sections,
    costUsd: 0,
    model: null,
  })
  return { words: sections.reduce((sum, s) => sum + countWords(`${s.heading} ${s.text}`), 0), pageCount: null }
}
