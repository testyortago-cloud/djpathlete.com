// The connection, for the tests of what a Study page does without one. What is asked with OPTIONS is serverAnswers().
import { act, waitFor } from "@testing-library/react"
import { expect, vi } from "vitest"

/** From now on nothing arrives. The answer waits until the page has asked whether the server is there, `times` times. */
export function cutConnection() {
  const fetched = vi.fn(async (_url: string, _init?: RequestInit): Promise<Response> => {
    throw new TypeError("Failed to fetch")
  })
  vi.stubGlobal("fetch", fetched)
  const looks = () => fetched.mock.calls.filter(([, init]) => init?.method === "OPTIONS").length
  return async (times = 1) => {
    await waitFor(() => expect(looks()).toBe(times))
    await new Promise((r) => setTimeout(r))
  }
}

/** For a test's own fetch: the server says that it is there. */
export const THERE = () => new Response(null, { status: 204 })

/** The server is there again, and the page has had the time to find out. For this the clock is the test's own from the start. */
export const OWN_CLOCK = { shouldAdvanceTime: true }
export async function connectionBack() {
  vi.stubGlobal("fetch", async () => THERE())
  await act(() => vi.advanceTimersByTimeAsync(5_000))
}
