// functions/src/study/load-passages.ts — a course's (or one module's) passages in reading order, for the writing
// steps. Every query carries business_id.
import type { SupabaseClient } from "@supabase/supabase-js"
import { byFileName } from "./file-order.js"
import type { SourcePassage } from "./write-cited.js"

export interface LoadedPassage extends SourcePassage {
  file_id: string
  file_name: string
  file_kind: string
  /** Null when the file is in no module. */
  module_id: string | null
  module_title: string | null
  lesson_id: string | null
  lesson_title: string | null
}

/** PostgREST's max rows: a single read past this is cut short without an error. */
const PAGE = 1000
/** File ids per passages query, so the ids never make the URL too long. */
const FILES_PER_QUERY = 100

type Page = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>

/** Every row of a query. `page` must order it, so that no row is missed between pages. */
export async function readAll<T>(what: string, page: (from: number, to: number) => Page): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw new Error(`[study] could not load ${what}: ${error.message}`)
    out.push(...((data ?? []) as T[]))
    if ((data ?? []).length < PAGE) return out
  }
}

type Placed = { id: string; position: number }
type TitledRow = Placed & { title: string }
type FileRow = { id: string; original_name: string; kind: string; module_id: string | null; lesson_id: string | null }

/**
 * Reading order is the course page's order: modules by position; in a module, its lessons' files by lesson position,
 * then its other files; files by name; and files in no module last.
 * Only ready files: one being read again, or whose reading failed, can still hold passages of its earlier reading.
 */
export async function loadPassages(
  supabase: SupabaseClient,
  { businessId, courseId, moduleId }: { businessId: string; courseId: string; moduleId?: string },
): Promise<LoadedPassage[]> {
  const modules = await readAll<TitledRow>("modules", (from, to) =>
    supabase
      .from("study_modules")
      .select("id, title, position")
      .eq("business_id", businessId)
      .eq("course_id", courseId)
      .order("position")
      .order("id")
      .range(from, to),
  )
  const lessons = modules.length
    ? await readAll<TitledRow>("lessons", (from, to) =>
        supabase
          .from("study_lessons")
          .select("id, title, position")
          .eq("business_id", businessId)
          .in(
            "module_id",
            modules.map((m) => m.id),
          )
          .order("position")
          .order("id")
          .range(from, to),
      )
    : []
  const courseFiles = await readAll<FileRow>("files", (from, to) =>
    supabase
      .from("study_files")
      .select("id, original_name, kind, module_id, lesson_id")
      .eq("business_id", businessId)
      .eq("course_id", courseId)
      .eq("status", "ready")
      .order("id")
      .range(from, to),
  )
  const files = moduleId ? courseFiles.filter((f) => f.module_id === moduleId) : courseFiles

  // Rank by place in the ordered lists; "in no module" and "in no lesson" come last. Files that
  // tie go by name.
  const rank = (rows: Placed[]) => {
    const at = new Map(rows.map((r, i) => [r.id, i]))
    return (id: string | null) => (id === null ? undefined : at.get(id)) ?? rows.length
  }
  const moduleRank = rank(modules)
  const lessonRank = rank(lessons)
  files.sort(
    (a, b) =>
      moduleRank(a.module_id) - moduleRank(b.module_id) ||
      lessonRank(a.lesson_id) - lessonRank(b.lesson_id) ||
      byFileName(a, b),
  )

  const byFile = new Map<string, LoadedPassage[]>(files.map((f) => [f.id, []]))
  const fileById = new Map(files.map((f) => [f.id, f]))
  const titleOf = new Map([...modules, ...lessons].map((r) => [r.id, r.title]))
  const title = (id: string | null) => (id && titleOf.get(id)) || null
  for (let i = 0; i < files.length; i += FILES_PER_QUERY) {
    const ids = files.slice(i, i + FILES_PER_QUERY).map((f) => f.id)
    const rows = await readAll<SourcePassage & { file_id: string }>("passages", (from, to) =>
      supabase
        .from("study_chunks")
        .select("id, business_id, file_id, text, page_number, start_seconds")
        .eq("business_id", businessId)
        .eq("course_id", courseId)
        .in("file_id", ids)
        .order("file_id")
        .order("position")
        .range(from, to),
    )
    for (const r of rows) {
      const { original_name, kind, module_id, lesson_id } = fileById.get(r.file_id)!
      byFile.get(r.file_id)!.push({
        ...r,
        file_name: original_name,
        file_kind: kind,
        module_id,
        module_title: title(module_id),
        lesson_id,
        lesson_title: title(lesson_id),
      })
    }
  }
  return [...byFile.values()].flat()
}
