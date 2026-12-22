// The tries of one model call, through the real OpenAI client with only the network faked: so its own retries, the
// headers of its errors and its classes are the real ones.
import OpenAI from "openai"
import { describe, it, expect, vi, beforeEach } from "vitest"

const fetchMock = vi.fn()
const waits: number[] = []
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => new OpenAI({ apiKey: "test", baseURL: "https://none.test", fetch: fetchMock }),
}))
// The real wait, so that the signal ends it as it would; only a wait nobody stops is cut short.
vi.mock("node:timers/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:timers/promises")>()
  return {
    ...real,
    setTimeout: (ms: number, value: unknown, options?: { signal?: AbortSignal }) => {
      waits.push(ms)
      return real.setTimeout(options?.signal ? ms : 0, value, options)
    },
  }
})

import { askStudyModel, SONNET_PRICE } from "../study/ask-model.js"

const good = () =>
  Response.json({ choices: [{ message: { content: "yes" }, finish_reason: "stop" }], usage: { cost: 0.01 } })
const bad = (status: number, headers = {}) =>
  new Response(JSON.stringify({ error: { message: "busy" } }), { status, headers })
/** Answers one call after another; the last answer stays. */
const answers = (...each: (() => Response)[]) => {
  let n = 0
  fetchMock.mockImplementation(async () => each[Math.min(n++, each.length - 1)]())
}
const ask = (signal?: AbortSignal) => askStudyModel({ model: "m", messages: [] }, SONNET_PRICE, signal)

beforeEach(() => {
  vi.resetAllMocks()
  waits.length = 0
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("askStudyModel's tries", () => {
  it.each([408, 409, 429, 500, 502, 503])(
    "after a %i, waits a second, then four, and takes the third answer",
    async (s) => {
      answers(
        () => bad(s),
        () => bad(s),
        good,
      )
      expect(await ask()).toEqual({ content: "yes", cutOff: false, costUsd: 0.01 })
      expect(waits).toEqual([1_000, 4_000])
    },
  )

  it("gives up after three tries in all, with the status", async () => {
    answers(() => bad(503))
    await expect(ask()).rejects.toMatchObject({ status: 503 })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it.each([400, 401, 402, 403, 404, 422])("never tries a %i again", async (s) => {
    answers(() => bad(s, { "retry-after": "1", "x-should-retry": "true" }), good)
    await expect(ask()).rejects.toMatchObject({ status: s })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("tries again after a connection that failed", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }))
    fetchMock.mockImplementation(async () => good())
    expect((await ask()).content).toBe("yes")
    expect(waits).toEqual([1_000])
  })

  it.each([
    ["seconds", () => "7", 7_000],
    ["at once", () => "0", 0],
    ["no longer than 20 s", () => "3600", 20_000],
    ["a date far off", () => new Date(Date.now() + 3_600_000).toUTCString(), 20_000],
    ["a date that is past", () => new Date(0).toUTCString(), 0],
    ["something that cannot be read", () => "soon", 1_000],
  ])("waits what Retry-After asks: %s", async (_what, asked, ms) => {
    answers(() => bad(429, { "retry-after": asked() }), good)
    await ask()
    expect(waits).toEqual([ms])
  })

  it("ends the wait at once when it is stopped, and sends nothing more", async () => {
    answers(() => bad(429, { "retry-after": "20" }), good)
    const stop = new AbortController()
    const started = Date.now()
    setTimeout(() => stop.abort(), 20)
    await expect(ask(stop.signal)).rejects.toThrow(/abort/i)
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(waits).toEqual([20_000])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("never tries a stopped call again", async () => {
    const stop = new AbortController()
    fetchMock.mockImplementation(
      (_url, { signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    )
    setTimeout(() => stop.abort(), 20)
    await expect(ask(stop.signal)).rejects.toThrow(/abort/i)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(waits).toEqual([])
  })

  it("does not try again after a failure inside a 200: that answer may have cost money", async () => {
    answers(() => Response.json({ error: { code: 502, message: "down" }, usage: { cost: 0.02 } }), good)
    await expect(ask()).rejects.toMatchObject({ status: 502, costUsd: 0.02 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("a 200 with nothing in it is a failed call with its cost for a caller that must have an answer", async () => {
    answers(() => Response.json({ usage: { cost: 0.003 } }), good)
    await expect(
      askStudyModel({ model: "m", messages: [] }, SONNET_PRICE, undefined, undefined, true),
    ).rejects.toMatchObject({ message: expect.stringMatching(/nothing in it/), costUsd: 0.003 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("a 200 with nothing in it is an empty answer with its cost for every other caller, who tries again or falls back", async () => {
    answers(() => Response.json({ usage: { cost: 0.003 } }), good)
    expect(await ask()).toEqual({ content: "", cutOff: false, costUsd: 0.003 })
  })

  it("a try that hangs is ended by the per-try limit when one is given, and tried again", async () => {
    fetchMock.mockImplementation(
      (_url, { signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    )
    await expect(askStudyModel({ model: "m", messages: [] }, SONNET_PRICE, undefined, 30)).rejects.toThrow(/timed out/i)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})
