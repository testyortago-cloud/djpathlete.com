// @vitest-environment node
//
// The Assessments list and its counts filter by client in the QUERY, so a
// teammate's request never fetches another client's rows. The route test mocks
// this whole module, so this is the test that fails if the filter is dropped.
import { beforeEach, describe, expect, it, vi } from "vitest"

const calls = vi.hoisted(() => ({ in: [] as [string, string[]][] }))

vi.mock("@/lib/supabase", () => ({
  createServiceRoleClient: () => {
    const chain: Record<string, unknown> = {
      from: () => chain,
      select: () => chain,
      eq: () => chain,
      order: () => chain,
      in: (col: string, values: string[]) => {
        calls.in.push([col, values])
        return chain
      },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    }
    return chain
  },
}))

import { getAllPerformanceAssessments, getPerformanceAssessmentCounts } from "@/lib/db/performance-assessments"

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const NOTHING = "00000000-0000-0000-0000-000000000000"

beforeEach(() => {
  calls.in = []
})

describe.each([
  ["getAllPerformanceAssessments", getAllPerformanceAssessments],
  ["getPerformanceAssessmentCounts", getPerformanceAssessmentCounts],
] as const)("%s", (_name, read) => {
  it("filters to the teammate's clients", async () => {
    await read({ mode: "assigned", clientIds: [A] })
    expect(calls.in).toEqual([["client_user_id", [A]]])
  })

  it("matches nothing for a teammate with no clients — never unfiltered", async () => {
    await read({ mode: "assigned", clientIds: [] })
    expect(calls.in).toEqual([["client_user_id", [NOTHING]]])
  })

  it("adds no filter for the owner", async () => {
    await read({ mode: "all" })
    expect(calls.in).toEqual([])
  })
})
