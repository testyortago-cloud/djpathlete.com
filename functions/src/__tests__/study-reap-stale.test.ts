import { describe, it, expect, vi } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"
import { reapStaleStudy, reapStaleStudyFiles, reapStaleStudyOutputs } from "../study/reap-stale.js"

type Call = { op: string; payload?: unknown; filters: [string, string, unknown][] }

/**
 * A stand-in that actually applies the update's filters to `rows`, so a wrong cutoff or a missing status filter
 * changes which rows flip.
 */
type Row = {
  id: string
  business_id: string
  status: string
  processing_started_at: string | null
  processing_queued_at?: string | null
}

function fakeDb(rows: Row[]) {
  const calls: Call[] = []
  const client = {
    from(table: string) {
      expect(table).toBe("study_files")
      const call: Call = { op: "", filters: [] }
      calls.push(call)
      const matches = () =>
        rows.filter((r) =>
          call.filters.every(([op, col, val]) => {
            const v = (r as Record<string, unknown>)[col]
            if (op === "eq") return v === val
            if (op === "lt") return v != null && Date.parse(v as string) < Date.parse(val as string)
            if (op === "is") return v === val
            throw new Error(`unexpected filter ${op}`)
          }),
        )
      const b = {
        update: (payload: unknown) => ((call.op = "update"), (call.payload = payload), b),
        eq: (col: string, val: unknown) => (call.filters.push(["eq", col, val]), b),
        lt: (col: string, val: unknown) => (call.filters.push(["lt", col, val]), b),
        is: (col: string, val: unknown) => (call.filters.push(["is", col, val]), b),
        select: () => b,
        then: (res: (v: unknown) => unknown) => {
          const hit = matches()
          for (const r of hit) Object.assign(r, call.payload)
          return Promise.resolve({
            data: hit.map((r) => ({ id: r.id, business_id: r.business_id })),
            error: null,
          }).then(res)
        },
      }
      return b
    },
  }
  return { client: client as unknown as SupabaseClient, calls }
}

const NOW = new Date("2026-12-16T12:00:00Z")
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString()

describe("reapStaleStudyFiles", () => {
  it("fails a file processing for 41 minutes and leaves a 39-minute one alone", async () => {
    const rows = [
      { id: "old", business_id: "b1", status: "processing", processing_started_at: minutesAgo(41) },
      { id: "young", business_id: "b2", status: "processing", processing_started_at: minutesAgo(39) },
      { id: "done", business_id: "b1", status: "ready", processing_started_at: minutesAgo(90) },
    ]
    const db = fakeDb(rows)
    const result = await reapStaleStudyFiles(db.client, NOW)
    expect(result).toEqual({ reaped: 1, ids: ["old"] })
    expect(rows[0]).toMatchObject({ status: "failed", status_reason: "This took too long. Press Try again." })
    expect(rows[1].status).toBe("processing")
    expect(rows[2].status).toBe("ready")
    expect(typeof (rows[0] as Record<string, unknown>).processed_at).toBe("string")
  })

  it("a file never started: queued 2 h ago is left alone, queued 7 h ago fails with the could-not-start text", async () => {
    const hours = (h: number) => minutesAgo(h * 60)
    const rows: Row[] = [
      {
        id: "waiting",
        business_id: "b1",
        status: "processing",
        processing_started_at: null,
        processing_queued_at: hours(2),
      },
      {
        id: "lost",
        business_id: "b1",
        status: "processing",
        processing_started_at: null,
        processing_queued_at: hours(7),
      },
      {
        id: "started",
        business_id: "b2",
        status: "processing",
        processing_started_at: minutesAgo(5),
        processing_queued_at: hours(7),
      },
    ]
    const result = await reapStaleStudyFiles(fakeDb(rows).client, NOW)
    expect(result).toEqual({ reaped: 1, ids: ["lost"] })
    expect(rows[1]).toMatchObject({
      status: "failed",
      status_reason: "We couldn't start reading this file. Press Try again.",
    })
    expect(rows[0].status).toBe("processing")
    expect(rows[2].status).toBe("processing")
  })
})

describe("reapStaleStudyOutputs", () => {
  it("fails one being written that nothing has touched for 41 minutes, one still waiting only after 6 hours, and no other", async () => {
    const rows = [
      { id: "lost", status: "queued", updated_at: minutesAgo(7 * 60) },
      { id: "waiting", status: "queued", updated_at: minutesAgo(2 * 60) },
      { id: "dead", status: "generating", updated_at: minutesAgo(41) },
      { id: "working", status: "generating", updated_at: minutesAgo(39) },
      { id: "done", status: "ready", updated_at: minutesAgo(90) },
      { id: "already", status: "failed", updated_at: minutesAgo(90), error: "Another reason." },
      // A topic's page has no course.
      { id: "topic", kind: "topic", topic_id: "t1", course_id: null, status: "generating", updated_at: minutesAgo(41) },
      {
        id: "topic-lost",
        kind: "topic",
        topic_id: "t2",
        course_id: null,
        status: "queued",
        updated_at: minutesAgo(7 * 60),
      },
    ] as Record<string, unknown>[]
    let tests: ((r: Record<string, unknown>) => boolean)[] = []
    let patch = {}
    const b = {
      update: (p: object) => ((patch = p), (tests = []), b),
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), b),
      lt: (c: string, v: string) => (tests.push((r) => Date.parse(r[c] as string) < Date.parse(v)), b),
      select: async () => {
        const hit = rows.filter((r) => tests.every((t) => t(r)))
        for (const r of hit) Object.assign(r, patch)
        return { data: hit, error: null }
      },
    }
    const client = { from: (t: string) => (expect(t).toBe("study_outputs"), b) } as unknown as SupabaseClient
    expect(await reapStaleStudyOutputs(client, NOW)).toEqual({
      reaped: 4,
      ids: ["dead", "topic", "lost", "topic-lost"],
    })
    expect(rows[0]).toMatchObject({ status: "failed", error: "We couldn't start writing this. Press Try again." })
    expect(rows[2]).toMatchObject({ status: "failed", error: "This took too long. Press Try again to carry on." })
    expect(rows.map((r) => r.status)).toEqual([
      "failed",
      "queued",
      "failed",
      "generating",
      "ready",
      "failed",
      "failed",
      "failed",
    ])
    expect(rows[5].error).toBe("Another reason.")
  })
})

describe("reapStaleStudy", () => {
  it("one reaper failing is logged and noted, the other still runs, and nothing is thrown", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const asked: string[] = []
    const b = (table: string) => {
      const q = {
        update: () => q,
        eq: () => q,
        lt: () => q,
        is: () => q,
        select: async () =>
          table === "study_files"
            ? { data: null, error: { message: "connection reset" } }
            : { data: [{ id: "dead" }], error: null },
      }
      return q
    }
    const client = { from: (t: string) => (asked.push(t), b(t)) } as unknown as SupabaseClient
    expect(await reapStaleStudy(client, NOW)).toEqual({
      study: { error: "[study] reaping stale files failed: connection reset" },
      studyOutputs: { reaped: 2, ids: ["dead", "dead"] },
    })
    expect(asked).toContain("study_outputs")
    expect(logged).toHaveBeenCalledWith("[study] reaping stuck files failed", expect.any(Error))
  })
})
