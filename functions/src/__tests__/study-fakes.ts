// Fakes shared by the Study reader tests: a one-row Supabase stand-in and a recording Storage bucket.
import { writeFile } from "node:fs/promises"
import type { SupabaseClient } from "@supabase/supabase-js"

type Call = { table: string; op: string; payload?: unknown; filters: [string, string, unknown][] }

/**
 * A Supabase stand-in that records every call with its arguments AND keeps the one row as state: filters are
 * applied (eq, is), an update changes the row only when its filters match, and update().select() answers the rows
 * it changed. So the start stamp and the token-guarded final write behave as they would in Postgres.
 */
export function fakeDb(initial: Record<string, unknown> | null) {
  const calls: Call[] = []
  /** study_chunks is kept as a list: delete removes the rows its eq filters match, insert appends. */
  const state = { row: initial, chunks: [] as Record<string, unknown>[] }
  const client = {
    from(table: string) {
      const call: Call = { table, op: "", filters: [] }
      calls.push(call)
      const hit = () =>
        state.row && call.filters.every(([op, col, val]) => (op === "eq" || op === "is") && state.row![col] === val)
          ? state.row
          : null
      const b = {
        select: () => ((call.op ||= "select"), b),
        update: (payload: unknown) => ((call.op = "update"), (call.payload = payload), b),
        delete: () => ((call.op = "delete"), b),
        insert: (payload: unknown) => ((call.op = "insert"), (call.payload = payload), b),
        eq: (col: string, val: unknown) => (call.filters.push(["eq", col, val]), b),
        is: (col: string, val: unknown) => (call.filters.push(["is", col, val]), b),
        maybeSingle: async () => ({ data: hit() ? { ...hit() } : null, error: null }),
        then: (res: (v: unknown) => unknown) => {
          if (table === "study_chunks") {
            const match = (c: Record<string, unknown>) =>
              call.filters.every(([op, col, val]) => op === "eq" && c[col] === val)
            if (call.op === "delete") state.chunks = state.chunks.filter((c) => !match(c))
            if (call.op === "insert") state.chunks.push(...(call.payload as Record<string, unknown>[]))
            return Promise.resolve({ data: null, error: null }).then(res)
          }
          const r = hit()
          if (r && call.op === "update") Object.assign(r, call.payload)
          return Promise.resolve({ data: r ? [{ id: r.id }] : [], error: null }).then(res)
        },
      }
      return b
    },
  }
  return {
    client: client as unknown as SupabaseClient,
    calls,
    state,
    writes: () => calls.filter((c) => c.op === "update"),
    /** Every delete and insert on study_chunks, in order. */
    chunkWrites: () => calls.filter((c) => c.table === "study_chunks" && (c.op === "delete" || c.op === "insert")),
    /** The write that records the outcome (the last one; the first stamps processing_started_at). */
    final: () => calls.filter((c) => c.op === "update").at(-1)!,
  }
}

/**
 * A Storage bucket that keeps objects in a Map and records every save and prefix delete, in order. `download` with
 * a destination writes the bytes to disk, as the real SDK streams to a file.
 */
export function fakeBucket(objects: Record<string, Buffer> = {}) {
  const store = new Map(Object.entries(objects))
  const log: { op: "save" | "deleteFiles"; path: string; contentType?: string }[] = []
  const saves = new Map<string, { data: Buffer; contentType?: string }>()
  const bucket = {
    file: (path: string) => ({
      download: async (opts?: { destination?: string }) => {
        const data = store.get(path)
        if (!data) throw Object.assign(new Error(`No such object: ${path}`), { code: 404 })
        if (opts?.destination) {
          await writeFile(opts.destination, data)
          return []
        }
        return [data]
      },
      save: async (data: Buffer | string, opts?: { contentType?: string }) => {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
        store.set(path, buf)
        saves.set(path, { data: buf, contentType: opts?.contentType })
        log.push({ op: "save", path, contentType: opts?.contentType })
      },
    }),
    deleteFiles: async ({ prefix }: { prefix: string }) => {
      log.push({ op: "deleteFiles", path: prefix })
      for (const k of [...store.keys()]) if (k.startsWith(prefix)) store.delete(k)
    },
  }
  return {
    bucket,
    log,
    saves,
    json: (path: string) => JSON.parse(saves.get(path)!.data.toString("utf8")),
  }
}
