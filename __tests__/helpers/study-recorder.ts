// A Supabase stand-in that RECORDS every chain, so a test can assert the actual arguments (which table, which
// eq column and VALUE, what was inserted) instead of "a query ran". Every method returns the chain; awaiting it
// answers with whatever `respond` returns for that finished chain.
export type Op = [method: string, args: unknown[]]
export interface RecordedQuery {
  table: string
  ops: Op[]
}
/** `count` is what a count query answers. */
export type Reply = { data: unknown; error: unknown; count?: number }

export function createStudyRecorder(respond: (q: RecordedQuery) => Reply) {
  const queries: RecordedQuery[] = []
  const client = {
    from(table: string) {
      const q: RecordedQuery = { table, ops: [] }
      queries.push(q)
      const chain: unknown = new Proxy(
        {},
        {
          get(_t, prop: string) {
            if (prop === "then") {
              return (resolve: (v: Reply) => unknown, reject: (e: unknown) => unknown) =>
                Promise.resolve(respond(q)).then(resolve, reject)
            }
            return (...args: unknown[]) => {
              q.ops.push([prop, args])
              return chain
            }
          },
        },
      )
      return chain
    },
  }
  return { client, queries }
}

export const hasOp = (q: RecordedQuery, method: string, ...args: unknown[]) =>
  q.ops.some(([m, a]) => m === method && args.every((v, i) => JSON.stringify(a[i]) === JSON.stringify(v)))

/** The first argument of the first call to `method`, e.g. the object handed to insert() or update(). */
export const firstArg = (q: RecordedQuery, method: string) => q.ops.find(([m]) => m === method)?.[1][0]

/**
 * Every query must be tenant-scoped: reads, updates and deletes carry eq("business_id", id); inserts carry
 * business_id in every row they write.
 */
export function expectAllScoped(queries: RecordedQuery[], businessId: string) {
  const bad = queries.filter((q) => {
    const ins = firstArg(q, "insert")
    if (ins !== undefined) {
      const rows = (Array.isArray(ins) ? ins : [ins]) as Array<Record<string, unknown>>
      return !rows.every((r) => r.business_id === businessId)
    }
    return !hasOp(q, "eq", "business_id", businessId)
  })
  if (bad.length) throw new Error(`unscoped queries: ${JSON.stringify(bad)}`)
  if (!queries.length) throw new Error("no queries recorded")
}
