// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

type Options = { action: { label: string; onClick: () => void }; classNames: { actionButton: string } }
const toast = vi.hoisted(() => ({
  success: vi.fn<(message: string, options?: Options) => void>(),
  info: vi.fn(),
  error: vi.fn(),
}))
vi.mock("sonner", () => ({ toast }))
const refresh = vi.fn()
const router = { refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { GapsPanel } from "@/components/admin/study/GapsPanel"
import type { GapView } from "@/lib/study/question-view"

const gap = (id: string, status: GapView["status"], timesAsked = 1): GapView => ({
  id,
  question: `Question ${id}?`,
  timesAsked,
  firstAsked: "17 Dec 2026",
  lastAsked: "19 Dec 2026",
  status,
})
const OPEN = gap("a", "open", 3)
const DRAFTED = gap("b", "drafted")
const DISMISSED = gap("c", "dismissed")

let sent: { method: string; url: string; body: unknown }[]
const stubFetch = (answer: () => Response | Promise<Response>) =>
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ method: init.method!, url, body: JSON.parse(String(init.body)) })
    return answer()
  })
const done = () => new Response(null, { status: 204 })
const show = (gaps: GapView[]) => render(<GapsPanel gaps={gaps} />)
const choose = (value: "Dismissed" | "To study next") => {
  const select = screen.getByLabelText("Which questions to show") as HTMLSelectElement
  const option = within(select).getByRole("option", { name: value }) as HTMLOptionElement
  fireEvent.change(select, { target: { value: option.value } })
}
const questions = () => screen.queryAllByText(/^Question .\?$/).map((q) => q.textContent)
const row = (id: string) => within(screen.getByText(`Question ${id}?`).closest("tr")!)
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))

beforeEach(() => {
  vi.clearAllMocks()
  sent = []
  stubFetch(done)
})
afterEach(() => vi.unstubAllGlobals())

describe("the list", () => {
  it("starts with what is left to study, in the order given, and can show the dismissed ones", () => {
    show([OPEN, DISMISSED, DRAFTED])
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Question",
      "Times asked",
      "First asked",
      "Last asked",
      "Status",
      "Dismiss or put back",
    ])
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["To study next", "Dismissed"])
    expect(questions()).toEqual(["Question a?", "Question b?"])
    choose("Dismissed")
    expect(questions()).toEqual(["Question c?"])
    choose("To study next")
    expect(questions()).toEqual(["Question a?", "Question b?"])
  })

  it("says of each how often it was asked, when, and how it stands, also on a phone", () => {
    show([OPEN, DRAFTED, DISMISSED])
    const cells = (id: string) =>
      row(id)
        .getAllByRole("cell")
        .map((c) => c.textContent!.trim())
    // The first cell has it all for a phone, where the four after it are hidden.
    const phone = "First asked 17 Dec 2026Last asked 19 Dec 2026"
    const days = ["17 Dec 2026", "19 Dec 2026"]
    expect(cells("a")).toEqual([`Question a?To studyAsked 3 times${phone}`, "3", ...days, "To study", "Dismiss"])
    expect(cells("b")).toEqual([`Question b?Post startedAsked once${phone}`, "1", ...days, "Post started", "Dismiss"])
    choose("Dismissed")
    expect(cells("c")).toEqual([`Question c?DismissedAsked once${phone}`, "1", ...days, "Dismissed", "Put back"])
  })
})

describe("with nothing to show", () => {
  const ASK = "Nothing here yet. When you ask something your courses don't cover, it is added to this list."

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
    page.rerender(<GapsPanel gaps={[{ ...OPEN, status: "dismissed" }]} />)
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
    ["there is no connection", () => Promise.reject(new TypeError("No connection")), "No connection"],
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
