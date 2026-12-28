// Fakes shared by the tests of the Study write-ups (overview and report): a course held in memory, and the model.
import type { Mock } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"
import { UNITS } from "../study/numbers-and-sides.js"

export const BIZ = "biz-1"
export const RUN = { businessId: BIZ, outputId: "out-1", runToken: "run-1" }
export type Row = Record<string, unknown>

/** Tables held in memory: filters, orders, ranges, counts and updates behave as in Postgres. */
export function fakeDb(
  tables: Record<string, Row[]>,
  failOn?: (q: { table: string; op: string; payload?: Row }) => string | undefined,
) {
  const queries: {
    table: string
    op: string
    payload?: Row
    upsert?: { onConflict: string; ignoreDuplicates?: boolean }
    eq: Row
  }[] = []
  const searches: { name: string; p_course_ids: string[]; p_query: string }[] = []
  const client = {
    from(table: string) {
      const q: (typeof queries)[number] = { table, op: "select", eq: {} }
      queries.push(q)
      const tests: ((r: Row) => boolean)[] = []
      const orders: string[] = []
      let range: [number, number] = [0, 999]
      let counting = false
      const b = {
        select: (_c: string, o?: { count?: string }) => ((counting = !!o?.count), b),
        update: (payload: Row) => ((q.op = "update"), (q.payload = payload), b),
        delete: () => ((q.op = "delete"), b),
        upsert: (payload: Row, o: { onConflict: string; ignoreDuplicates?: boolean }) => (
          (q.op = "upsert"),
          (q.payload = payload),
          (q.upsert = o),
          b
        ),
        eq: (c: string, v: unknown) => ((q.eq[c] = v), tests.push((r) => r[c] === v), b),
        neq: (c: string, v: unknown) => (tests.push((r) => r[c] !== v), b),
        in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), b),
        order: (c: string) => (orders.push(c), b),
        range: (from: number, to: number) => ((range = [from, to]), b),
        then: (res: (v: unknown) => unknown) => {
          const error = failOn?.(q)
          if (error) return Promise.resolve({ data: null, count: null, error: { message: error } }).then(res)
          const rows = (tables[table] ??= [])
          if (q.op === "upsert") {
            const { onConflict, ignoreDuplicates } = q.upsert!
            const there = rows.find((r) => r[onConflict] === q.payload![onConflict])
            if (!there) rows.push(structuredClone(q.payload!))
            else if (!ignoreDuplicates) Object.assign(there, structuredClone(q.payload))
            return Promise.resolve({ data: null, error: null }).then(res)
          }
          const hit = rows.filter((r) => tests.every((t) => t(r)))
          if (q.op === "delete") tables[table] = rows.filter((r) => !hit.includes(r))
          // A copy, as the wire gives: later changes to the draft in memory must not reach a saved row.
          if (q.op === "update") for (const r of hit) Object.assign(r, structuredClone(q.payload))
          hit.sort((x, y) => {
            for (const o of orders) if (x[o] !== y[o]) return (x[o] as string) < (y[o] as string) ? -1 : 1
            return 0
          })
          const data = counting ? null : structuredClone(hit.slice(range[0], range[1] + 1))
          return Promise.resolve({ data, count: hit.length, error: null }).then(res)
        },
      }
      return b
    },
    /** The passage search: every passage it may answer, in the table's order, the best first. */
    rpc(name: string, args: { p_business_id: string; p_course_ids: string[]; p_query: string; p_limit: number }) {
      searches.push({ name, ...args })
      const hit = (tables.study_chunks ?? []).filter(
        (r) => r.business_id === args.p_business_id && args.p_course_ids.includes(r.course_id as string),
      )
      const data = hit.slice(0, args.p_limit).map((r, i) => ({ ...r, score: 1 / (61 + i) }))
      return Promise.resolve({ data, error: null })
    },
  }
  return { client: client as unknown as SupabaseClient, queries, searches }
}

/** A course of `modules` modules, one ready file each with two passages. Module ids m1, m2, … */
export function course(modules: number, output: Row = {}, failOn?: Parameters<typeof fakeDb>[1]) {
  const own = { business_id: BIZ, course_id: "c1" }
  const ids = Array.from({ length: modules }, (_, i) => i + 1)
  const tables = {
    study_outputs: [
      {
        ...own,
        id: "out-1",
        kind: "overview",
        status: "queued",
        run_token: "run-1",
        content: null,
        draft: null,
        error: null,
        dropped_lines: 0,
        cost_usd: 0,
        model: null,
        generated_at: null,
        ...output,
      } as Row,
    ],
    study_modules: ids.map((n) => ({ ...own, id: `m${n}`, title: `Module ${n}`, position: n })) as Row[],
    study_lessons: [] as Row[],
    study_files: ids.map((n) => ({
      ...own,
      id: `f${n}`,
      original_name: `file-${n}.pdf`,
      kind: "pdf",
      module_id: `m${n}`,
      lesson_id: null,
      status: "ready",
      created_at: `2026-01-0${n}`,
    })) as Row[],
    study_chunks: ids.flatMap((n) =>
      [0, 1].map((position) => ({
        ...own,
        id: `f${n}-${position}`,
        file_id: `f${n}`,
        position,
        text: `Passage ${position} of file ${n}.`,
        page_number: position + 1,
        start_seconds: null,
      })),
    ) as Row[],
  }
  const db = fakeDb(tables, failOn)
  return { ...db, tables, row: tables.study_outputs[0] }
}

export const reply = (content: unknown, cost: number) => ({
  choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }],
  usage: { cost },
})
/** Both checks, of lines (Sonnet) and of differences (Haiku). Sonnet writes as well, so the model does not tell. */
export const isCheck = (body: { messages: { content: unknown }[] }) =>
  String(body.messages[0].content).startsWith("You check ")
const userText = (body: { messages: { role: string; content: unknown }[] }) =>
  JSON.stringify(body.messages.find((m) => m.role === "user")!.content)

/**
 * The model: each writing call answers one good line citing P1 and one line with an invented source (dropped), for
 * $0.01; each check says yes, for $0.001. The line says the call's number in words, since no passage has it: `count`.
 * `fail` can throw, or answer something else, at a writing call.
 */
export function fakeModel(createMock: Mock, count = (n: number): string => UNITS[n]) {
  const written: string[] = []
  function model(fail: (n: number, signal?: AbortSignal) => unknown = () => undefined) {
    written.length = 0
    createMock.mockImplementation(async (body, opts?: { signal?: AbortSignal }) => {
      if (isCheck(body)) {
        const n = (userText(body).match(/<line n=/g) ?? []).length
        return reply({ verdicts: Array.from({ length: n }, (_, i) => ({ line: i + 1, supported: true })) }, 0.001)
      }
      written.push(userText(body))
      const instead = await fail(written.length, opts?.signal)
      if (instead) return instead
      const keys: string[] = body.response_format.json_schema.schema.required
      const lines = [
        { text: `Line from call ${count(written.length)}.`, cites: ["P1"] },
        { text: "Invented.", cites: ["P9"] },
      ]
      return reply(Object.fromEntries(keys.map((k, i) => [k, i === 0 ? lines : []])), 0.01)
    })
  }
  return { written, model }
}

export const error402 = () => Object.assign(new Error("402 insufficient credits"), { status: 402 })
