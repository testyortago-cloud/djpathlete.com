// A Study course held in memory, read by both the app and the functions code, for the tests that the two agree.
import type { SupabaseClient } from "@supabase/supabase-js"

type Row = Record<string, unknown>
export const BIZ = "biz-1"
const own = { business_id: BIZ, course_id: "c1" }
const file = (id: string, created_at: string, module_id: string | null, lesson_id: string | null = null) => ({
  ...own,
  id,
  original_name: id,
  kind: "pdf",
  module_id,
  lesson_id,
  created_at,
  status: "ready",
})
// Everything that decides the order is out of step with the ids: modules, lessons, file names, positions. By id, by
// upload time and by plain text "Lesson 10" comes before "Lesson 2".
export const TABLES: Record<string, Row[]> = {
  study_modules: [
    { ...own, id: "m-a", title: "A", position: 1 },
    { ...own, id: "m-b", title: "B", position: 0 },
    { ...own, id: "m-empty", title: "Empty", position: 2 },
  ],
  study_lessons: [
    { business_id: BIZ, id: "l-a", title: "Lesson A", module_id: "m-b", position: 1 },
    { business_id: BIZ, id: "l-b", title: "Lesson B", module_id: "m-b", position: 0 },
  ],
  study_files: [
    file("f1", "2026-01-01", null),
    { ...file("f3", "2026-01-06", "m-a"), original_name: "Lesson 2" },
    { ...file("f2", "2026-01-05", "m-a"), original_name: "Lesson 10" },
    file("f4", "2026-01-02", "m-b"),
    file("f5", "2026-01-03", "m-b", "l-a"),
    file("f6", "2026-01-04", "m-b", "l-b"),
    { ...file("f7", "2026-01-04", "m-a"), status: "processing" },
    { ...file("f8", "2026-01-04", "m-empty"), status: "failed" },
  ],
  study_chunks: [
    ...["f1", "f2", "f3", "f4", "f5", "f6", "f7"].flatMap((f) =>
      [10, 2, 0].map((position) => ({
        ...own,
        id: `${f}-${position}`,
        file_id: f,
        position,
        text: " Four words\nin  each. ",
        page_number: 1,
        start_seconds: null,
      })),
    ),
    { business_id: "biz-2", course_id: "c1", id: "theirs", file_id: "f1", position: 5, text: "Another business's." },
  ],
}
export const client = {
  from(table: string) {
    const tests: ((r: Row) => boolean)[] = []
    const orders: string[] = []
    let range = [0, 999]
    let columns = "*"
    const asked = (r: Row) =>
      columns === "*" ? r : Object.fromEntries(columns.split(", ").map((c) => [c, r[c]] as const))
    const b = {
      select: (c: string) => ((columns = c), b),
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), b),
      in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), b),
      order: (c: string) => (orders.push(c), b),
      range: (from: number, to: number) => ((range = [from, to]), b),
      then: (res: (v: unknown) => unknown) => {
        const hit = TABLES[table].filter((r) => tests.every((t) => t(r)))
        hit.sort((x, y) => {
          for (const o of orders) if (x[o] !== y[o]) return (x[o] as string) < (y[o] as string) ? -1 : 1
          return 0
        })
        return Promise.resolve({ data: hit.slice(range[0], range[1] + 1).map(asked), error: null }).then(res)
      },
    }
    return b
  },
} as unknown as SupabaseClient
