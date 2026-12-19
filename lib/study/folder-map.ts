// lib/study/folder-map.ts — turns a dropped folder (or loose files) into a course plan. Pure: no React, no fetch.
// Folder = course, sub-folder = module, file = a file in that module (lessons are only ever added by hand). The uploader shows this plan before anything is sent.
import { classifyStudyFile, studyLengthRefusal, studySizeRefusal, type StudyUploadKind } from "@/lib/study/file-kinds"

export type PlannedItem =
  | { kind: "file"; path: string; fileKind: StudyUploadKind; size: number }
  | { kind: "loom"; path: string; url: string }
export type PlannedModule = { title: string; items: PlannedItem[] }
export type PlannedCourse = { title: string; modules: PlannedModule[]; loose: PlannedItem[] }
export type Refused = { path: string; reason: string }
/** `seconds`: a video's length, when the browser could read it. */
export type StudyEntry = { path: string; size: number; type?: string; seconds?: number | null }

const SKIPPED_NAMES = new Set(["thumbs.db", "desktop.ini"]) // dotfiles are skipped by their leading "."
/** For a link he pasted. */
export const NOT_LOOM_LINK =
  "That doesn't look like a Loom link. Open the video in Loom, copy its link, then paste it here."
const NOT_LOOM_FILE = "Only Loom links can be added. If this link is to a video, download the video and add that."
const natural = new Intl.Collator(undefined, { numeric: true })

// A Mac may save a .webloc as a binary plist; its URL is still plain ASCII inside, so Loom links are found by shape.
const LOOM_IN_TEXT = /https:\/\/(?:www\.)?loom\.com\/(?:share|embed)\/[A-Za-z0-9_-]+/
const MAX_TITLE = 200 // the routes refuse longer titles
const baseName = (path: string) => path.split("/").pop() ?? path

export function parseWebloc(text: string): string | null {
  const xml = /<key>\s*URL\s*<\/key>\s*<string>\s*([^<]*?)\s*<\/string>/i.exec(text)?.[1]
  return xml || LOOM_IN_TEXT.exec(text)?.[0] || null
}

export function isLoomUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return (
      u.protocol === "https:" &&
      (u.hostname === "loom.com" || u.hostname === "www.loom.com") &&
      (u.pathname.startsWith("/share/") || u.pathname.startsWith("/embed/"))
    )
  } catch {
    return false
  }
}

export function planStudyUpload(
  entries: StudyEntry[],
  readWebloc: (path: string) => string | null,
): { courses: PlannedCourse[]; refused: Refused[] } {
  const courses = new Map<string, PlannedCourse>()
  const modules = new Map<string, PlannedModule>()
  const refused: Refused[] = []

  for (const { path, size, seconds } of entries) {
    const parts = path.split("/").filter(Boolean)
    const name = parts[parts.length - 1] ?? ""
    if (!name || size === 0 || name.startsWith(".") || SKIPPED_NAMES.has(name.toLowerCase())) continue

    let item: PlannedItem
    if (name.toLowerCase().endsWith(".webloc")) {
      const url = readWebloc(path)
      if (!url || !isLoomUrl(url)) {
        refused.push({ path, reason: NOT_LOOM_FILE })
        continue
      }
      item = { kind: "loom", path, url }
    } else {
      const kind = classifyStudyFile(name)
      if (!kind.ok) {
        refused.push({ path, reason: kind.reason })
        continue
      }
      const reason = studySizeRefusal(kind.kind, size) ?? (kind.kind === "video" ? studyLengthRefusal(seconds) : null)
      if (reason) {
        refused.push({ path, reason })
        continue
      }
      item = { kind: "file", path, fileKind: kind.kind, size }
    }

    const courseTitle = parts.length > 1 ? parts[0].slice(0, MAX_TITLE) : ""
    let course = courses.get(courseTitle)
    if (!course) courses.set(courseTitle, (course = { title: courseTitle, modules: [], loose: [] }))
    if (parts.length <= 2) {
      course.loose.push(item)
      continue
    }
    const moduleTitle = parts.slice(1, -1).join(" / ").slice(0, MAX_TITLE)
    const key = `${courseTitle}\n${moduleTitle}`
    let mod = modules.get(key)
    if (!mod) {
      modules.set(key, (mod = { title: moduleTitle, items: [] }))
      course.modules.push(mod)
    }
    mod.items.push(item)
  }

  const planned = [...courses.values()]
  for (const c of planned) {
    c.modules.sort((a, b) => natural.compare(a.title, b.title))
    for (const m of c.modules) m.items.sort((a, b) => natural.compare(baseName(a.path), baseName(b.path)))
  }
  return { courses: planned, refused }
}
