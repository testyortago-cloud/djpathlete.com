// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, renderHook } from "@testing-library/react"

const refresh = vi.fn()
const router = { refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { refreshAfter, refreshPage, studyApi } from "@/components/admin/study/study-api"
import { useRefreshWhile } from "@/components/admin/study/WriteUpPanel"
import { THERE } from "./connection"

// A refresh that cannot reach the server takes the whole page away, and the browser's error page comes instead.
const GONE: [string, () => Response][] = [
  [
    "no answer",
    () => {
      throw new TypeError("Failed to fetch")
    },
  ],
  ["an answer that the server is not there", () => new Response(null, { status: 502 })],
]
/** The looks that wait for their answer, when the server takes its time. */
let waiting: (() => void)[]
let looks: { url: string; method?: string }[]
const server = (says: () => Response, slow = false) =>
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    looks.push({ url, method: init?.method })
    if (slow) await new Promise<void>((r) => waiting.push(r))
    return says()
  })

beforeEach(() => {
  refresh.mockReset()
  looks = []
  waiting = []
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("refreshPage", () => {
  it.each(GONE)("with %s it leaves the page as it is", async (_what, says) => {
    server(says)
    await refreshPage(router)
    expect(looks).toEqual([{ url: "/api/admin/study/ask", method: "OPTIONS" }])
    expect(refresh).not.toHaveBeenCalled()
  })

  it("draws the page again once the server has answered, not before", async () => {
    server(THERE, true)
    const done = refreshPage(router)
    expect(looks).toHaveLength(1)
    expect(refresh).not.toHaveBeenCalled()
    waiting.forEach((answer) => answer())
    await done
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe("refreshAfter: what he did has to come on the page, also when the connection was just gone", () => {
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const down = GONE[0][1]
  beforeEach(() => {
    vi.useFakeTimers()
    window.history.replaceState(null, "", "/admin/study/topics/t1")
  })

  it("refreshes once, and looks no more, when the server answers", async () => {
    server(THERE)
    void refreshAfter(router)
    await pass(60_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(looks).toHaveLength(1)
  })

  it.each(GONE)("with %s it looks again every 5 s, and refreshes when the server is back", async (_what, says) => {
    server(says)
    void refreshAfter(router)
    await pass(15_000)
    expect(looks).toHaveLength(4)
    expect(refresh).not.toHaveBeenCalled()
    server(THERE)
    await pass(5_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    await pass(60_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("gives up after 2 minutes", async () => {
    server(down)
    void refreshAfter(router)
    await pass(600_000)
    expect(looks).toHaveLength(24)
    server(THERE)
    await pass(60_000)
    expect(refresh).not.toHaveBeenCalled()
  })

  it("stops when he goes to another page, also when the answer is on its way", async () => {
    server(down)
    void refreshAfter(router)
    await pass(5_000)
    server(THERE, true)
    await pass(5_000)
    expect(waiting).toHaveLength(1)
    window.history.replaceState(null, "", "/admin/study")
    waiting[0]()
    await pass(60_000)
    expect(refresh).not.toHaveBeenCalled()
    expect(looks).toHaveLength(3)
  })

  // What a page looked like is kept for half a minute, and he may be back by then.
  it("the first time it refreshes where he is by then", async () => {
    server(THERE, true)
    void refreshAfter(router)
    window.history.replaceState(null, "", "/admin/study")
    waiting[0]()
    await pass(0)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("after a second thing he did, only that one goes on looking", async () => {
    server(down)
    void refreshAfter(router)
    await pass(1_000)
    void refreshAfter(router)
    await pass(9_000)
    expect(looks).toHaveLength(3)
    server(THERE)
    await pass(60_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe("useRefreshWhile: every 5 s while something is being written or read", () => {
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const start = (writing = true) =>
    renderHook((props: { writing: boolean }) => useRefreshWhile(props.writing), { initialProps: { writing } })
  beforeEach(() => void vi.useFakeTimers())

  it("refreshes, and stops when it has been written", async () => {
    server(THERE)
    const page = start()
    await pass(4_999)
    expect(refresh).not.toHaveBeenCalled()
    await pass(1)
    expect(refresh).toHaveBeenCalledTimes(1)
    await pass(5_000)
    expect(refresh).toHaveBeenCalledTimes(2)
    page.rerender({ writing: false })
    await pass(20_000)
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(looks).toHaveLength(2)
  })

  it("asks nothing when nothing is being written", async () => {
    server(THERE)
    start(false)
    await pass(20_000)
    expect(looks).toEqual([])
  })

  it.each(GONE)("with %s it leaves the page, keeps looking, and goes on when the server is back", async (_w, says) => {
    server(says)
    start()
    await pass(15_000)
    expect(looks).toHaveLength(3)
    expect(refresh).not.toHaveBeenCalled()
    server(THERE)
    await pass(5_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("does not look again while a look is on its way", async () => {
    server(THERE, true)
    start()
    await pass(17_000)
    expect(looks).toHaveLength(1)
    waiting[0]()
    await pass(0)
    expect(refresh).toHaveBeenCalledTimes(1)
    await pass(3_000)
    expect(looks).toHaveLength(2)
  })

  it.each([
    ["he has left the page", (page: ReturnType<typeof start>) => page.unmount()],
    ["it has been written", (page: ReturnType<typeof start>) => page.rerender({ writing: false })],
  ])("draws nothing when the answer comes after %s", async (_when, ends) => {
    server(THERE, true)
    const page = start()
    await pass(5_000)
    expect(looks).toHaveLength(1)
    ends(page)
    waiting[0]()
    await pass(20_000)
    expect(refresh).not.toHaveBeenCalled()
    expect(looks).toHaveLength(1)
  })
})

// A refresh of somebody who is signed out goes to the login page, and "Sign in again in another tab, then try again here"
// can no longer be followed. What he typed, and the list of files that failed, would be gone too.
describe("after an answer that he is signed out", () => {
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  /** What he pressed is refused, or works, and the server says whether he is signed in. */
  let signedIn: boolean
  let asked: string[]
  const press = () => studyApi("/api/admin/study/topics/t1/checked", "PUT", {}).catch(() => {})
  beforeEach(() => {
    vi.useFakeTimers()
    signedIn = false
    asked = []
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      asked.push(url)
      if (init?.method === "OPTIONS") return THERE()
      if (url === "/api/session/alive") return Response.json({ alive: signedIn })
      return signedIn ? Response.json({}) : Response.json({ error: "You are signed out." }, { status: 401 })
    })
  })

  it.each([
    ["the refresh after what he did", () => void refreshAfter(router)],
    ["the 5 s clock", () => void renderHook(() => useRefreshWhile(true))],
  ])("%s leaves the page, and goes on once he has signed in in another tab", async (_what, start) => {
    await press()
    start()
    await pass(20_000)
    expect(refresh).not.toHaveBeenCalled()
    signedIn = true
    await pass(5_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("asks whether he is signed in only then, and no more once something he did has worked", async () => {
    signedIn = true
    await press()
    await refreshPage(router)
    signedIn = false
    await press()
    signedIn = true
    await press()
    await refreshPage(router)
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(asked).not.toContain("/api/session/alive")
  })
})
