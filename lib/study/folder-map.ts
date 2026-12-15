// lib/study/folder-map.ts — turns a dropped folder (or loose files) into a course plan. Pure: no React, no fetch.
// Folder = course, sub-folder = module, file = lesson. The uploader shows this plan before anything is sent.
import { classifyStudyFile, STUDY_MAX_UPLOAD_BYTES, type StudyUploadKind } from "@/lib/study/file-kinds"

export type PlannedItem =
  | { kind: "file"; path: string; fileKind: StudyUploadKind; size: number }
  | { kind: "loom"; path: string; url: string }
export type PlannedLesson = { title: string; item: PlannedItem }
export type PlannedModule = { title: string; lessons: PlannedLesson[] }
export type PlannedCourse = { title: string; modules: PlannedModule[]; loose: PlannedItem[] }
export type Refused = { path: string; reason: string }
export type StudyEntry = { path: string; size: number; type?: string }

const SKIPPED_NAMES = new Set(["thumbs.db", "desktop.ini"]) // dotfiles are skipped by their leading "."
const NOT_LOOM = "Only Loom links can be added this way."
const TOO_BIG = "This file is over 200 MB. Large videos will be supported soon."
const natural = new Intl.Collator(undefined, { numeric: true })

// A Mac may save a .webloc as a binary plist; its URL is still plain ASCII inside, so Loom links are found by shape.
const LOOM_IN_TEXT = /https:\/\/(?:www\.)?loom\.com\/(?:share|embed)\/[A-Za-z0-9_-]+/
const MAX_TITLE = 200 // the routes refuse longer titles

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

  for (const { path, size } of entries) {
    const parts = path.split("/").filter(Boolean)
    const name = parts[parts.length - 1] ?? ""
    if (!name || size === 0 || name.startsWith(".") || SKIPPED_NAMES.has(name.toLowerCase())) continue

    let item: PlannedItem
    if (name.toLowerCase().endsWith(".webloc")) {
      const url = readWebloc(path)
      if (!url || !isLoomUrl(url)) {
        refused.push({ path, reason: NOT_LOOM })
        continue
      }
      item = { kind: "loom", path, url }
    } else {
      const kind = classifyStudyFile(name)
      if (!kind.ok) {
        refused.push({ path, reason: kind.reason })
        continue
      }
      if (size > STUDY_MAX_UPLOAD_BYTES) {
        refused.push({ path, reason: TOO_BIG })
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
      modules.set(key, (mod = { title: moduleTitle, lessons: [] }))
      course.modules.push(mod)
    }
    const dot = name.lastIndexOf(".")
    mod.lessons.push({ title: (dot > 0 ? name.slice(0, dot) : name).slice(0, MAX_TITLE), item })
  }

  const planned = [...courses.values()]
  for (const c of planned) {
    c.modules.sort((a, b) => natural.compare(a.title, b.title))
    for (const m of c.modules) m.lessons.sort((a, b) => natural.compare(a.title, b.title))
  }
  return { courses: planned, refused }
}
