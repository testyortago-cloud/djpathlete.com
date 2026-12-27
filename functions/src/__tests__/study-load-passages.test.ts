import { describe, it, expect } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"
import { loadPassages } from "../study/load-passages.js"

const BIZ = "biz-1"
const OTHER = "biz-2"
type Row = Record<string, unknown>

/** A read-only stand-in that applies filters, orders and ranges to its tables, and caps a read at 1000 rows. */
function db(tables: Record<string, Row[]>, failOn?: string) {
  const queries: { table: string; eq: Row; in: Record<string, unknown[]> }[] = []
  const client = {
    from(table: string) {
      const q = { table, eq: {} as Row, in: {} as Record<string, unknown[]> }
      const orders: string[] = []
      let columns: string[] = []
      queries.push(q)
      const b = {
        select: (c: string) => ((columns = c.split(", ")), b),
        eq: (col: string, v: unknown) => ((q.eq[col] = v), b),
        in: (col: string, v: unknown[]) => ((q.in[col] = v), b),
        order: (col: string) => (orders.push(col), b),
        range: async (from: number, to: number) => {
          if (table === failOn) return { data: null, error: { message: "boom" } }
          const rows = (tables[table] ?? [])
            .filter((r) => Object.entries(q.eq).every(([k, v]) => r[k] === v))
            .filter((r) => Object.entries(q.in).every(([k, v]) => v.includes(r[k])))
            .sort((x, y) => {
              for (const o of orders) if (x[o] !== y[o]) return (x[o] as string) < (y[o] as string) ? -1 : 1
              return 0
            })
            .slice(from, Math.min(to + 1, from + 1000))
            .map((r) => Object.fromEntries(columns.map((c) => [c, r[c]])))
          return { data: rows, error: null }
        },
      }
      return b
    },
  }
  return { client: client as unknown as SupabaseClient, queries }
}

const course = { business_id: BIZ, course_id: "c1" }
const file = (id: string, created_at: string, module_id: string | null, lesson_id: string | null = null) => ({
  ...course,
  id,
  original_name: `${id}.pdf`,
  kind: "pdf",
  module_id,
  lesson_id,
  created_at,
  status: "ready",
})
const chunk = (file_id: string, position: number, extra: Row = {}) => ({
  ...course,
  id: `${file_id}-${position}`,
  file_id,
  position,
  text: `Passage ${position} of ${file_id}.`,
  page_number: position + 1,
  start_seconds: null,
  ...extra,
})

const TABLES = {
  study_modules: [
    { ...course, id: "m-a", title: "Module A", position: 1 },
    { ...course, id: "m-b", title: "Module B", position: 0 },
  ],
  study_lessons: [
    { business_id: BIZ, id: "l-a", title: "Lesson A", module_id: "m-b", position: 1 },
    { business_id: BIZ, id: "l-b", title: "Lesson B", module_id: "m-b", position: 0 },
  ],
  // f2 and f3 are in one module: by id, by upload time and by plain text "Lesson 10" comes first, and it must not.
  study_files: [
    file("f1", "2026-01-01", null),
    { ...file("f2", "2026-01-05", "m-a"), original_name: "Lesson 10.pdf" },
    { ...file("f3", "2026-01-06", "m-a"), original_name: "Lesson 2.pdf" },
    file("f4", "2026-01-02", "m-b"),
    file("f5", "2026-01-03", "m-b", "l-a"),
    file("f6", "2026-01-04", "m-b", "l-b"),
    { ...file("f7", "2026-01-01", "m-a"), business_id: OTHER },
    { ...file("f8", "2026-01-01", null), course_id: "c2" },
  ],
  study_chunks: [
    ...["f1", "f2", "f3", "f4", "f5", "f6", "f8"].map((f) => chunk(f, 0)),
    chunk("f3", 10),
    chunk("f3", 2),
    chunk("f7", 0, { business_id: OTHER }),
    // A stray row of the other business under this business's file: only the passage's own filter can stop it.
    chunk("f3", 5, { business_id: OTHER }),
  ],
}

describe("loadPassages", () => {
  it("reads in the course page's order: module, lesson, file name, passage position; no module last", async () => {
    const out = await loadPassages(db(TABLES).client, { businessId: BIZ, courseId: "c1" })
    expect(out.map((p) => p.id)).toEqual(["f6-0", "f5-0", "f4-0", "f3-0", "f3-2", "f3-10", "f2-0", "f1-0"])
    expect(out[0]).toEqual({
      id: "f6-0",
      business_id: BIZ,
      file_id: "f6",
      file_name: "f6.pdf",
      file_kind: "pdf",
      module_id: "m-b",
      module_title: "Module B",
      lesson_id: "l-b",
      lesson_title: "Lesson B",
      text: "Passage 0 of f6.",
      page_number: 1,
      start_seconds: null,
    })
    expect(out.at(-1)).toMatchObject({
      file_id: "f1",
      module_id: null,
      module_title: null,
      lesson_id: null,
      lesson_title: null,
    })
  })

  it("reads one module when asked", async () => {
    const out = await loadPassages(db(TABLES).client, { businessId: BIZ, courseId: "c1", moduleId: "m-a" })
    expect(out.map((p) => p.id)).toEqual(["f3-0", "f3-2", "f3-10", "f2-0"])
  })

  it("leaves out a file that is not ready, even when it still has passages", async () => {
    const study_files = TABLES.study_files.map((f) =>
      f.id === "f3" ? { ...f, status: "processing" } : f.id === "f5" ? { ...f, status: "failed" } : f,
    )
    const out = await loadPassages(db({ ...TABLES, study_files }).client, { businessId: BIZ, courseId: "c1" })
    expect(out.map((p) => p.file_id)).toEqual(["f6", "f4", "f2", "f1"])
  })

  it("filters every query by business", async () => {
    const { client, queries } = db(TABLES)
    await loadPassages(client, { businessId: BIZ, courseId: "c1" })
    expect(new Set(queries.map((q) => q.table))).toEqual(
      new Set(["study_modules", "study_lessons", "study_files", "study_chunks"]),
    )
    for (const q of queries) expect(q.eq.business_id, q.table).toBe(BIZ)
  })

  it("brings back more than 1000 passages whole", async () => {
    const study_chunks = Array.from({ length: 2300 }, (_, i) => chunk(i % 2 ? "f2" : "f3", i))
    const out = await loadPassages(db({ ...TABLES, study_chunks }).client, { businessId: BIZ, courseId: "c1" })
    expect(out).toHaveLength(2300)
    expect(new Set(out.map((p) => p.id)).size).toBe(2300)
  })

  it("asks for at most 100 files' passages at a time, and misses none", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `g${String(i).padStart(3, "0")}`)
    const { client, queries } = db({
      study_files: ids.map((id) => file(id, id, null)),
      study_chunks: ids.map((id) => chunk(id, 0)),
    })
    const out = await loadPassages(client, { businessId: BIZ, courseId: "c1" })
    expect(out.map((p) => p.file_id)).toEqual(ids)
    expect(queries.filter((q) => q.table === "study_chunks").map((q) => q.in.file_id.length)).toEqual([100, 100, 50])
  })

  it("throws when a read fails, never returning part of a course", async () => {
    await expect(loadPassages(db(TABLES, "study_chunks").client, { businessId: BIZ, courseId: "c1" })).rejects.toThrow(
      "could not load passages: boom",
    )
  })
})
