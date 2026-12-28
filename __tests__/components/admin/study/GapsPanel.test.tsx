// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

type Options = {
  action: { label: string; onClick: (event?: { preventDefault: () => void }) => void }
  cancel?: { label: string }
  classNames: { actionButton: string; cancelButton?: string }
  duration?: number
}
const toast = vi.hoisted(() => ({
  success: vi.fn<(message: string, options?: Options) => void>(),
  info: vi.fn(),
  error: vi.fn(),
}))
vi.mock("sonner", () => ({ toast }))
const refresh = vi.fn()
const push = vi.fn()
const router = { refresh, push }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { GapsPanel } from "@/components/admin/study/GapsPanel"
import { keepOutline, keptOutline } from "@/lib/study/outline-handover"
import type { GapView } from "@/lib/study/question-view"
import { withKeyboard } from "./keyboard"

const gap = (id: string, status: GapView["status"], timesAsked = 1): GapView => ({
  id,
  question: `Question ${id}?`,
  timesAsked,
  firstAsked: "17 Dec 2026",
  lastAsked: "19 Dec 2026",
  status,
  topicId: null,
})
const OPEN = gap("a", "open", 3)
const DRAFTED = gap("b", "drafted")
const DISMISSED = gap("c", "dismissed")

let sent: { method: string; url: string; body: unknown }[]
const stubFetch = (answer: () => Response | Promise<Response>) =>
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ method: init.method!, url, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) })
    return answer()
  })
const done = () => new Response(null, { status: 204 })
const show = (gaps: GapView[], canDraft = true) => render(<GapsPanel gaps={gaps} canDraft={canDraft} />)
const lists = () => within(screen.getByRole("group", { name: "Which questions to show" }))
const choose = (value: "Dismissed" | "To study next") =>
  fireEvent.click(lists().getByRole("button", { name: new RegExp(`^${value},`) }))
const questions = () => screen.queryAllByText(/^Question .\?$/).map((q) => q.textContent)
const row = (id: string) => within(screen.getByText(`Question ${id}?`).closest("tr")!)
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  sent = []
  stubFetch(done)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("the list", () => {
  it("starts with what is left to study, in the order given, and can show the dismissed ones", () => {
    show([OPEN, DISMISSED, DRAFTED])
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Question",
      "Times asked",
      "First asked",
      "Last asked",
      "Actions",
    ])
    expect(questions()).toEqual(["Question a?", "Question b?"])
    choose("Dismissed")
    expect(questions()).toEqual(["Question c?"])
    choose("To study next")
    expect(questions()).toEqual(["Question a?", "Question b?"])
  })

  it("one that a topic's page left leads to that page, and says nothing about asking", () => {
    show([OPEN, { ...DRAFTED, topicId: "t1", timesAsked: 0 }])
    expect(row("b").getByRole("link", { name: "From a topic's page" }).getAttribute("href")).toBe(
      "/admin/study/topics/t1",
    )
    expect(row("b").getByText("17 Dec 2026")).toBeTruthy()
    expect(row("b").getAllByText("–")).toHaveLength(3)
    expect(row("b").queryByText(/asked/i)).toBeNull()
    expect(row("a").queryByRole("link")).toBeNull()
    expect(row("a").getByText("Asked 3 times")).toBeTruthy()
  })

  // A switch, not a dropdown: both lists, and how many are in each, can be seen without opening anything.
  it("shows both lists side by side, the open one solid, with how many are in each", () => {
    show([OPEN, DRAFTED, DISMISSED])
    const tabs = () =>
      lists()
        .getAllByRole("button")
        .map((b) => [
          b.getAttribute("aria-label"),
          b.textContent,
          b.getAttribute("aria-pressed"),
          b.classList.contains("bg-primary"),
        ])
    expect(tabs()).toEqual([
      ["To study next, 2 questions", "To study next2", "true", true],
      ["Dismissed, 1 question", "Dismissed1", "false", false],
    ])
    choose("Dismissed")
    expect(tabs().map(([, , pressed, solid]) => [pressed, solid])).toEqual([
      ["false", false],
      ["true", true],
    ])
  })

  // G1: a Status column read "To study" on every row of its tab. Only "Post started" says anything, so only it shows.
  it("says of each how often it was asked and when, and only a started post says how it stands, also on a phone", () => {
    show([OPEN, DRAFTED, DISMISSED])
    const cells = (id: string) =>
      row(id)
        .getAllByRole("cell")
        .map((c) => c.textContent!.trim())
    // The first cell has it all for a narrow screen, where the four after it are hidden.
    const narrow = "First asked 17 Dec 2026Last asked 19 Dec 2026"
    const days = ["17 Dec 2026", "19 Dec 2026"]
    expect(cells("a")).toEqual([`Question a?Asked 3 times${narrow}`, "3", ...days, "Draft a post Dismiss"])
    expect(cells("b")).toEqual([`Question b?Post startedAsked once${narrow}`, "1", ...days, "Draft a post Dismiss"])
    choose("Dismissed")
    expect(cells("c")).toEqual([`Question c?Asked once${narrow}`, "1", ...days, "Put back Delete"])
  })
})

describe("with nothing to show", () => {
  const ASK =
    "Nothing here yet. When you ask something your courses don't cover, it is added to this list. So is a topic whose page can't say when to refer someone on."

  it("and nothing ever, says how a question comes here, with the way to ask one", () => {
    show([])
    expect(screen.getByText(ASK)).toBeTruthy()
    expect(screen.getByRole("link", { name: "Ask a question" }).getAttribute("href")).toBe("/admin/study/ask")
    choose("Dismissed")
    expect(screen.getByText("Nothing dismissed.")).toBeTruthy()
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("because all of them are dismissed, says that", () => {
    show([DISMISSED])
    expect(screen.getByText("Nothing left to study. Everything on this list has been dismissed.")).toBeTruthy()
    expect(screen.queryByText(ASK)).toBeNull()
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("because none is dismissed, says that", () => {
    show([OPEN])
    choose("Dismissed")
    expect(screen.getByText("Nothing dismissed.")).toBeTruthy()
  })
})

describe("dismiss and put back", () => {
  const URL_OF = (id: string) => `/api/admin/study/gaps/${id}`

  it.each([
    ["an open", OPEN],
    ["a drafted", DRAFTED],
  ])("dismisses %s one at once, and Undo makes it what it was", async (_what, { id, status }) => {
    show([OPEN, DRAFTED])
    press(`Dismiss Question ${id}?`)
    expect(screen.queryByRole("alertdialog")).toBeNull()
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    const [words, options] = toast.success.mock.calls[0]
    expect([words, options!.action.label]).toEqual(["Dismissed", "Undo"])
    expect(sent).toEqual([{ method: "PATCH", url: URL_OF(id), body: { status: "dismissed" } }])
    expect(refresh).toHaveBeenCalledTimes(1)

    await act(async () => options!.action.onClick())
    expect(sent[1]).toEqual({ method: "PATCH", url: URL_OF(id), body: { status } })
    expect(toast.success.mock.calls[1]).toEqual(["Back on your list"])
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it("Undo still works when the row has left the page", async () => {
    const page = show([OPEN])
    press("Dismiss Question a?")
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    page.rerender(<GapsPanel gaps={[{ ...OPEN, status: "dismissed" }]} canDraft />)
    expect(questions()).toEqual([])
    await act(async () => toast.success.mock.calls[0][1]!.action.onClick())
    expect(sent[1]).toEqual({ method: "PATCH", url: URL_OF("a"), body: { status: "open" } })
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it("puts a dismissed one back", async () => {
    show([DISMISSED])
    choose("Dismissed")
    press("Put back Question c?")
    await waitFor(() => expect(toast.success.mock.calls).toEqual([["Back on your list"]]))
    expect(sent).toEqual([{ method: "PATCH", url: URL_OF("c"), body: { status: "open" } }])
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("has an Undo that a thumb can hit on a phone: Sonner's own is 24 px high", async () => {
    show([OPEN])
    press("Dismiss Question a?")
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(toast.success.mock.calls[0][1]!.classNames.actionButton).toContain("h-11!")
  })

  it("sends one request for two quick presses", async () => {
    let arrives = (_: Response) => {}
    stubFetch(() => new Promise((resolve) => (arrives = resolve)))
    show([OPEN])
    press("Dismiss Question a?")
    press("Dismiss Question a?")
    await act(async () => arrives(done()))
    expect(sent).toHaveLength(1)
  })

  it.each([
    ["Dismiss", OPEN],
    ["Put back", DISMISSED],
  ])("when %s no longer fits, because the list is old, says so and gets the new one", async (button, gap) => {
    stubFetch(() => new Response(JSON.stringify({ error: "Not found" }), { status: 404 }))
    show([gap])
    if (gap === DISMISSED) choose("Dismissed")
    press(`${button} ${gap.question}`)
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledExactlyOnceWith("This list has changed. Here is the new one."),
    )
    expect(refresh).toHaveBeenCalledTimes(1)
    for (const other of [toast.success, toast.error]) expect(other).not.toHaveBeenCalled()
  })

  it.each([
    ["the server says no", () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }), "Forbidden"],
    [
      "there is no connection",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "No answer came back. Check your connection, then try again.",
    ],
  ])("when %s, says so, and the row stays as it was", async (_what, answer, words) => {
    stubFetch(answer)
    show([OPEN])
    press("Dismiss Question a?")
    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith(words))
    expect(toast.success).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
    expect(questions()).toEqual(["Question a?"])
    expect(screen.getByRole("button", { name: "Dismiss Question a?" })).toHaveProperty("disabled", false)
  })
})

describe("where the keyboard is when the row has gone", () => {
  const D = gap("d", "open")
  const E = gap("e", "open")
  const button = (name: string) => screen.getByRole("button", { name })
  const filter = () => lists().getByRole("button", { pressed: true })
  /** Presses with the focus on it. The page is drawn once more before the row has gone. */
  async function leaves(name: string, gaps: GapView[], meanwhile = () => {}) {
    button(name).focus()
    await act(async () => press(name))
    meanwhile()
    shown.rerender(<GapsPanel gaps={list} canDraft />)
    list = gaps
    shown.rerender(<GapsPanel gaps={gaps} canDraft />)
    expect(screen.queryByRole("button", { name })).toBeNull()
  }
  let list: GapView[]
  let shown: ReturnType<typeof show>
  const start = (...gaps: GapView[]) => void (shown = show((list = gaps)))
  const gone = (g: GapView): GapView => ({ ...g, status: "dismissed" })
  beforeEach(withKeyboard)

  it("is on the same button of the next row, else of the one before, else on the filter", async () => {
    start(OPEN, DRAFTED, D, E)
    await leaves("Dismiss Question b?", [OPEN, gone(DRAFTED), D, E])
    expect(document.activeElement).toBe(button("Dismiss Question d?"))
    await leaves("Dismiss Question e?", [OPEN, gone(DRAFTED), D, gone(E)])
    expect(document.activeElement).toBe(button("Dismiss Question d?"))
    await leaves("Dismiss Question d?", [OPEN, gone(DRAFTED), gone(D), gone(E)])
    expect(document.activeElement).toBe(button("Dismiss Question a?"))
    await leaves("Dismiss Question a?", [gone(OPEN), gone(DRAFTED), gone(D), gone(E)])
    expect(document.activeElement).toBe(filter())

    choose("Dismissed")
    await leaves("Put back Question a?", [OPEN, gone(DRAFTED), gone(D), gone(E)])
    expect(document.activeElement).toBe(button("Put back Question b?"))
  })

  it("is on the next that is still there, when more than one row has gone", async () => {
    start(OPEN, DRAFTED, E)
    await leaves("Dismiss Question a?", [gone(OPEN), gone(DRAFTED), E])
    expect(document.activeElement).toBe(button("Dismiss Question e?"))
  })

  it("goes past a row whose outline is being written: its button takes no press", async () => {
    stubFetch(() => (sent.at(-1)!.method === "POST" ? new Promise<Response>(() => {}) : done()))
    start(OPEN, DRAFTED, E)
    press("Draft a post about Question b?")
    await leaves("Dismiss Question a?", [gone(OPEN), DRAFTED, E])
    expect(document.activeElement).toBe(button("Dismiss Question e?"))
  })

  it("stays where he has gone in the meantime, with the keyboard or with a press on the page", async () => {
    start(OPEN, DRAFTED, E)
    await leaves("Dismiss Question a?", [gone(OPEN), DRAFTED, E], () => filter().focus())
    expect(document.activeElement).toBe(filter())
    await leaves("Dismiss Question b?", [gone(OPEN), gone(DRAFTED), E], () => {
      fireEvent.pointerDown(document.body)
      ;(document.activeElement as HTMLElement).blur()
    })
    expect(document.activeElement).toBe(document.body)
  })

  it("stays on the page after a press with the mouse, or the space bar would press what he does not see", async () => {
    vi.restoreAllMocks()
    start(OPEN, E)
    await leaves("Dismiss Question a?", [gone(OPEN), E])
    expect(document.activeElement).toBe(document.body)
  })

  it("is left alone when it was not in the row: some browsers do not give it to a button that the mouse presses", async () => {
    start(OPEN, DRAFTED)
    press("Dismiss Question a?")
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    shown.rerender(<GapsPanel gaps={[gone(OPEN), DRAFTED]} canDraft />)
    expect(questions()).toEqual(["Question b?"])
    expect(document.activeElement).toBe(document.body)
  })
})

describe("draft a post", () => {
  const PROMPT = "Wall slides & walls\n\nCover these points:\n- What they train"
  const COST = "Each outline costs less than $0.01."
  const BLOG_WRITER = "/admin/blog/new?outline=study"
  const NOT_KEPT =
    "Your browser did not keep the outline, so it cannot be opened. Let this site store data, then press Draft a post again."
  const outline = (prompt = PROMPT) => new Response(JSON.stringify({ prompt }))
  const draft = (id: string) => screen.getByRole("button", { name: `Draft a post about Question ${id}?` })
  /** Answers when told to, so that a test can look in between. */
  const held = () => {
    let arrives = (_: Response) => {}
    stubFetch(() => new Promise((resolve) => (arrives = resolve)))
    return (answer: Response) => act(async () => arrives(answer))
  }

  it.each([OPEN, DRAFTED])("asks for an outline, keeps it, and opens the blog writer: %j", async ({ id }) => {
    stubFetch(() => outline())
    show([OPEN, DRAFTED])
    fireEvent.click(draft(id))
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1))
    expect(sent).toEqual([{ method: "POST", url: `/api/admin/study/gaps/${id}/outline`, body: undefined }])
    // Only a mark: what is in an address goes to Google.
    expect(push.mock.calls).toEqual([[BLOG_WRITER]])
    expect(keptOutline()).toBe(PROMPT)
    // So that "Post started" is there when he comes back.
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(push.mock.invocationCallOrder[0]).toBeLessThan(refresh.mock.invocationCallOrder[0])
  })

  it("makes one call for any number of presses, on this row or another, until the blog writer is there", async () => {
    const answer = held()
    show([OPEN, DRAFTED])
    const [a, b] = [draft("a"), draft("b")] as HTMLButtonElement[]
    fireEvent.click(a)
    expect(a.textContent).toBe("Writing the outline")
    expect(a.querySelector(".animate-spin")).toBeTruthy()
    expect(b.textContent).toBe("Draft a post")
    expect([a.disabled, b.disabled]).toEqual([true, true])
    expect(screen.getByRole("button", { name: "Dismiss Question a?" })).toHaveProperty("disabled", true)
    expect(screen.getByRole("button", { name: "Dismiss Question b?" })).toHaveProperty("disabled", false)
    for (const button of [a, b, a]) fireEvent.click(button)
    expect(sent).toHaveLength(1)
    await answer(outline())
    expect(push).toHaveBeenCalledTimes(1)
    expect([a.disabled, b.disabled]).toEqual([true, true])
  })

  it.each([
    [
      "with the route's own sentence",
      () => new Response(JSON.stringify({ error: "It is empty." }), { status: 502 }),
      "It is empty.",
    ],
  ])("a failure %s is said, and the row stays as it was", async (_what, answer, words) => {
    stubFetch(answer)
    show([OPEN])
    fireEvent.click(draft("a"))
    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith(words))
    expect(push).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
    expect(draft("a")).toHaveProperty("disabled", false)
    expect(draft("a").textContent).toBe("Draft a post")
  })

  // The server goes on without us: the outline was most likely made and paid for, and the gap marked "Post started".
  it.each([
    ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an answer that broke off half way", () => Promise.resolve(new Response('{"prom'))],
  ])("with %s, says the outline was lost and shows the list as it is now", async (_what, answer) => {
    // The look before the refresh (OPTIONS) gets through; only the outline's answer was lost.
    stubFetch(() => (sent.at(-1)!.method === "OPTIONS" ? new Response(null, { status: 204 }) : answer()))
    show([OPEN])
    fireEvent.click(draft("a"))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(
        "The connection was lost before the outline came back. Press Draft a post again to make it again.",
      ),
    )
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(push).not.toHaveBeenCalled()
    expect(draft("a")).toHaveProperty("disabled", false)
  })

  it("that was dismissed in another tab shows the new list, as Dismiss does", async () => {
    stubFetch(() => new Response(JSON.stringify({ error: "Not found" }), { status: 404 }))
    show([OPEN])
    fireEvent.click(draft("a"))
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledExactlyOnceWith("This list has changed. Here is the new one."),
    )
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it("says so when the browser does not keep the outline, and opens no empty blog writer", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("no", "QuotaExceededError")
    })
    stubFetch(() => outline())
    show([OPEN])
    fireEvent.click(draft("a"))
    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith(NOT_KEPT))
    expect(push).not.toHaveBeenCalled()
    expect(draft("a")).toHaveProperty("disabled", false)
    // The gap says "Post started" by now.
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  describe("when he has gone to another page in the meantime", () => {
    const assign = vi.fn()
    const confirm = vi.fn()
    const isOn = (pathname: string) => vi.stubGlobal("location", { assign, pathname })
    beforeEach(() => {
      isOn("/admin/study/topics")
      vi.stubGlobal("confirm", confirm.mockReset())
    })
    const leaveAndGet = async (prompt: string) => {
      const answer = held()
      const page = show([OPEN])
      fireEvent.click(draft("a"))
      page.unmount()
      await answer(outline(prompt))
      return toast.success.mock.lastCall!
    }

    it("leaves him there, and says that the outline is ready until he presses something", async () => {
      const [words, options] = await leaveAndGet(PROMPT)
      expect(toast.success).toHaveBeenCalledTimes(1)
      expect(words).toBe("Your outline is ready.")
      expect(options).toMatchObject({ duration: Infinity, action: { label: "Open" }, cancel: { label: "Close" } })
      for (const button of [options!.classNames.actionButton, options!.classNames.cancelButton]) {
        expect(button).toContain("max-md:h-11!")
      }
      expect(push).not.toHaveBeenCalled()
      expect(assign).not.toHaveBeenCalled()
      expect(refresh).toHaveBeenCalledTimes(1)
      expect(keptOutline()).toBeUndefined()
    })

    it("does not take the place of another one, which the blog writer has by then", async () => {
      const answers: ((r: Response) => void)[] = []
      stubFetch(() => new Promise((resolve) => void answers.push(resolve)))
      const before = show([OPEN, DRAFTED])
      fireEvent.click(draft("a"))
      before.unmount()
      show([OPEN, DRAFTED])
      fireEvent.click(draft("b"))
      await act(async () => answers[1](outline("The second")))
      expect(push.mock.calls).toEqual([[BLOG_WRITER]])
      await act(async () => answers[0](outline("The first")))
      expect(toast.success.mock.lastCall![0]).toBe("Your outline is ready.")
      expect(push).toHaveBeenCalledTimes(1)
      expect(keptOutline()).toBe("The second")
    })

    it("each message opens its own outline, also after another one was written", async () => {
      const [, first] = await leaveAndGet("The first")
      await leaveAndGet("The second")
      first!.action.onClick()
      expect(keptOutline()).toBe("The first")
      expect(assign.mock.calls).toEqual([[BLOG_WRITER]])
    })

    describe("to the blog writer, where opening it takes away what he is working on", () => {
      const POSTS = ["/admin/blog/new", "/admin/blog/p1/edit"]
      const QUESTION = "This closes the post you have open, and what you did not save is lost. Open the new outline?"

      it.each(POSTS)("asks first, and opens it on yes: %s", async (pathname) => {
        const [, options] = await leaveAndGet("The first")
        keepOutline("The second")
        isOn(pathname)
        confirm.mockReturnValue(true)
        options!.action.onClick()
        expect(confirm.mock.calls).toEqual([[QUESTION]])
        expect(keptOutline()).toBe("The first")
        expect(assign.mock.calls).toEqual([[BLOG_WRITER]])
      })

      it.each(POSTS)("on no everything stays, also the message with its outline: %s", async (pathname) => {
        const [, options] = await leaveAndGet("The first")
        keepOutline("The second")
        isOn(pathname)
        confirm.mockReturnValue(false)
        const preventDefault = vi.fn()
        options!.action.onClick({ preventDefault })
        expect(confirm).toHaveBeenCalledTimes(1)
        expect(keptOutline()).toBe("The second")
        expect(assign).not.toHaveBeenCalled()
        expect(toast.error).not.toHaveBeenCalled()
        // Else Sonner takes the message away, and the outline with it.
        expect(preventDefault).toHaveBeenCalledTimes(1)

        confirm.mockReturnValue(true)
        options!.action.onClick()
        expect(keptOutline()).toBe("The first")
        expect(assign.mock.calls).toEqual([[BLOG_WRITER]])
      })

      it.each(["/admin/study/gaps", "/admin/blog"])("asks nothing on another page: %s", async (pathname) => {
        const [, options] = await leaveAndGet(PROMPT)
        isOn(pathname)
        options!.action.onClick()
        expect(confirm).not.toHaveBeenCalled()
        expect(keptOutline()).toBe(PROMPT)
        expect(assign.mock.calls).toEqual([[BLOG_WRITER]])
      })
    })

    it("says so when the browser does not keep it, opens no empty blog writer, and lets him press Open again", async () => {
      const [, options] = await leaveAndGet(PROMPT)
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("no", "QuotaExceededError")
      })
      const preventDefault = vi.fn()
      options!.action.onClick({ preventDefault })
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(NOT_KEPT)
      // Else Sonner takes the message away, and the outline with it.
      expect(preventDefault).toHaveBeenCalledTimes(1)
      expect(assign).not.toHaveBeenCalled()
    })
  })

  it("tells a screen reader that the outline is being written, in a line that is always there", async () => {
    const answer = held()
    show([OPEN])
    const status = screen.getByRole("status")
    expect(status.textContent).toBe("")
    fireEvent.click(draft("a"))
    expect(status.textContent).toBe("Writing the outline")
    await answer(new Response("{}", { status: 502 }))
    expect(status.textContent).toBe("")
    expect(screen.getByRole("status")).toBe(status)
  })

  it("is the main button of the two, with its cost said once above the list", () => {
    show([OPEN, DRAFTED])
    expect(draft("a").dataset.variant).toBe("default")
    expect(screen.getByRole("button", { name: "Dismiss Question a?" }).dataset.variant).toBe("outline")
    expect(screen.getAllByText(COST)).toHaveLength(1)
  })

  it("is not there for a dismissed one, nor for somebody who may not open the blog, and nor is its cost", () => {
    const page = show([OPEN, DRAFTED, DISMISSED])
    choose("Dismissed")
    expect(screen.getByRole("button", { name: "Put back Question c?" })).toBeTruthy()
    expect(screen.queryByText("Draft a post")).toBeNull()
    expect(screen.queryByText(COST)).toBeNull()
    page.unmount()
    show([OPEN, DRAFTED], false)
    expect(screen.getByRole("button", { name: "Dismiss Question a?" })).toBeTruthy()
    expect(screen.queryByText("Draft a post")).toBeNull()
    expect(screen.queryByText(COST)).toBeNull()
  })
})

// Dismiss is the soft way off "To study next". Off the Dismissed list a question can go for good: it is the same
// record as the one under Recent questions on Ask, so it goes from there too.
describe("Delete", () => {
  it("is on dismissed questions only", () => {
    show([OPEN, DRAFTED, DISMISSED])
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull()
    choose("Dismissed")
    expect(row("c").getByRole("button", { name: "Delete Question c?" })).toBeTruthy()
  })

  it("asks first, then deletes the question and fetches the list again", async () => {
    const calls: string[] = []
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url}`)
      return done()
    })
    show([DISMISSED])
    choose("Dismissed")
    fireEvent.click(row("c").getByRole("button", { name: "Delete Question c?" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog.textContent).toContain(
      "This deletes “Question c?” and its answer, from Ask too. This can't be undone.",
    )
    expect(calls).toEqual([])
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(calls).toEqual(["DELETE /api/admin/study/questions/c"])
  })

  it("is not on one that a topic's page left: without it, that page made again would put the question back", () => {
    show([{ ...DISMISSED, topicId: "t1", timesAsked: 0 }])
    choose("Dismissed")
    expect(row("c").getByRole("button", { name: "Put back Question c?" })).toBeTruthy()
    expect(row("c").queryByRole("button", { name: /^Delete/ })).toBeNull()
  })
})
