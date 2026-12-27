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
  /** study_chunks is kept as a list: delete removes and update changes the rows its filters match, insert appends. */
  const state = {
    row: initial,
    chunks: [] as Record<string, unknown>[],
    /** study_areas: the coach's own body areas. Each belongs to a business, and a read must ask for that one. */
    areas: [] as { business_id: string; code: string; label: string }[],
  }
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
        gte: (col: string, val: unknown) => (call.filters.push(["gte", col, val]), b),
        maybeSingle: async () => ({ data: hit() ? { ...hit() } : null, error: null }),
        then: (res: (v: unknown) => unknown) => {
          if (table === "study_chunks") {
            const match = (c: Record<string, unknown>) =>
              call.filters.every(([op, col, val]) =>
                op === "gte" ? (c[col] as number) >= (val as number) : op === "eq" && c[col] === val,
              )
            if (call.op === "update") for (const c of state.chunks.filter(match)) Object.assign(c, call.payload)
            if (call.op === "delete") state.chunks = state.chunks.filter((c) => !match(c))
            if (call.op === "insert") state.chunks.push(...(call.payload as Record<string, unknown>[]))
            return Promise.resolve({ data: null, error: null }).then(res)
          }
          if (table === "study_areas") {
            const data = state.areas.filter((a) =>
              call.filters.some(([, col, v]) => col === "business_id" && v === a.business_id),
            )
            return Promise.resolve({ data, error: null }).then(res)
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
 * a destination writes the bytes to disk, as the real SDK streams to a file. Every save gives an object a new
 * generation, and a save tied to an older one (or to an object that is gone) answers 412, as Storage does.
 */
export function fakeBucket(objects: Record<string, Buffer> = {}) {
  const store = new Map(Object.entries(objects))
  const generations = new Map(Object.keys(objects).map((k) => [k, 1]))
  let nextGeneration = 2
  const log: { op: "save" | "delete" | "deleteFiles"; path: string; contentType?: string }[] = []
  const saves = new Map<string, { data: Buffer; contentType?: string }>()
  const bucket = {
    file: (path: string, at?: { generation?: number }) => ({
      name: path,
      exists: async () => [store.has(path)],
      delete: async () => {
        log.push({ op: "delete", path })
        store.delete(path)
      },
      getSignedUrl: async () => [`https://signed.example/${path}`],
      getMetadata: async () => {
        if (!store.has(path)) throw Object.assign(new Error(`No such object: ${path}`), { code: 404 })
        return [{ generation: String(generations.get(path)) }]
      },
      download: async (opts?: { destination?: string }) => {
        const data = store.get(path)
        const old = at?.generation !== undefined && at.generation !== generations.get(path)
        if (!data || old) throw Object.assign(new Error(`No such object: ${path}`), { code: 404 })
        if (opts?.destination) {
          await writeFile(opts.destination, data)
          return []
        }
        return [data]
      },
      save: async (
        data: Buffer | string,
        opts?: { contentType?: string; preconditionOpts?: { ifGenerationMatch?: number } },
      ) => {
        const wanted = opts?.preconditionOpts?.ifGenerationMatch
        if (wanted !== undefined && (!store.has(path) || wanted !== generations.get(path))) {
          throw Object.assign(new Error("conditionNotMet"), { code: 412 })
        }
        generations.set(path, nextGeneration++)
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
        store.set(path, buf)
        saves.set(path, { data: buf, contentType: opts?.contentType })
        log.push({ op: "save", path, contentType: opts?.contentType })
      },
    }),
    getFiles: async ({ prefix }: { prefix: string }) => [
      [...store.keys()].filter((k) => k.startsWith(prefix)).map((k) => bucket.file(k)),
    ],
    deleteFiles: async ({ prefix }: { prefix: string }) => {
      log.push({ op: "deleteFiles", path: prefix })
      for (const k of [...store.keys()]) if (k.startsWith(prefix)) store.delete(k)
    },
  }
  return {
    bucket,
    log,
    saves,
    paths: () => [...store.keys()].sort(),
    json: (path: string) => JSON.parse(saves.get(path)!.data.toString("utf8")),
  }
}
