// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a) } }))
const refresh = vi.fn()
const router = { refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { CourseOverview } from "@/components/admin/study/CourseOverview"
import type { OverviewView } from "@/lib/study/overview-view"

const URL = "/api/admin/study/courses/c1/generate"
const line = (text: string, label = "a.pdf, page 4", href: string | null = "/files/f1?page=4") => ({
  text,
  sources: [{ label, href }],
})
const finished: NonNullable<OverviewView["finished"]> = {
  madeOn: "18 Dec 2026",
  droppedLines: 3,
  unreadFiles: 1,
  course: [{ key: "key_ideas", lines: [line("Course point.")] }],
  modules: [
    {
      id: "m1",
      title: "Module 1",
      sections: [
        { key: "tests_and_exercises", lines: [line("Module point."), line("Old point.", "Source removed", null)] },
        { key: "rules_of_thumb", lines: [line("A rule.")] },
      ],
    },
    { id: "m2", title: "Module 2", sections: [] },
  ],
}
const view = (extra: Partial<OverviewView> = {}): OverviewView => ({ state: "ready", reason: null, finished, ...extra })
const show = (overview: OverviewView | null) => render(<CourseOverview courseId="c1" overview={overview} />)

function stubFetch(cost: object, postReply: Response = new Response("{}")) {
  const calls: { method: string; url: string; body: unknown }[] = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return method === "GET" ? new Response(JSON.stringify(cost)) : postReply.clone()
  })
  return calls
}
const COST = { estimate: { usd: 0.08, label: "about $0.08" }, unreadFiles: 6, resumes: false }
const press = (name: string, within_: { getByRole: typeof screen.getByRole } = screen) =>
  fireEvent.click(within_.getByRole("button", { name }))

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("CourseOverview", () => {
  it("with none yet: says what it does, then shows the cost, and sends nothing until that is accepted", async () => {
    const calls = stubFetch(COST)
    show(null)
    expect(screen.getByText(/A short summary of each module/)).toBeTruthy()
    expect(calls).toEqual([])
    press("Make overview")
    const dialog = within(screen.getByRole("dialog"))
    expect(dialog.getByText("Working out the cost…")).toBeTruthy()
    expect(dialog.getByRole("button", { name: "Make overview" })).toHaveProperty("disabled", true)
    await dialog.findByText("This will cost about $0.08.")
    expect(dialog.getByText("6 files have not been read yet, so they will not be in it.")).toBeTruthy()
    expect(calls).toEqual([{ method: "GET", url: `${URL}?kind=overview`, body: undefined }])

    press("Make overview", dialog)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(calls.slice(1)).toEqual([
      { method: "POST", url: URL, body: { kind: "overview", confirm: true, mode: "new", shownUsd: 0.08 } },
    ])
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("Cancel sends nothing", async () => {
    const calls = stubFetch({ ...COST, unreadFiles: 1 })
    show(null)
    press("Make overview")
    const dialog = within(await screen.findByRole("dialog"))
    await dialog.findByText("1 file has not been read yet, so it will not be in it.")
    press("Cancel", dialog)
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(calls.map((c) => c.method)).toEqual(["GET"])
  })

  it("says nothing about unread files when there are none", async () => {
    stubFetch({ ...COST, unreadFiles: 0 })
    show(null)
    press("Make overview")
    await screen.findByText("This will cost about $0.08.")
    expect(screen.queryByText(/not been read yet/)).toBeNull()
  })

  it("shows why there is no cost, and cannot be accepted", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "None read." }), { status: 409 }))
    show(null)
    press("Make overview")
    const dialog = within(await screen.findByRole("dialog"))
    await dialog.findByText("None read.")
    expect(dialog.getByRole("button", { name: "Make overview" })).toHaveProperty("disabled", true)
  })

  it("a refused start shows the reason and refreshes", async () => {
    stubFetch(COST, new Response(JSON.stringify({ error: "Already being written." }), { status: 409 }))
    show(null)
    press("Make overview")
    await screen.findByText("This will cost about $0.08.")
    press("Make overview", within(screen.getByRole("dialog")))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Already being written."))
    expect(refresh).toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("a cost that went up stays in the dialog, shown afresh, and needs another press", async () => {
    const error = "The cost has changed. Please check it again."
    const now = { error, estimate: { usd: 0.2, label: "about $0.20" }, unreadFiles: 2, resumes: false }
    const calls = stubFetch(COST, new Response(JSON.stringify(now), { status: 409 }))
    show(null)
    press("Make overview")
    const dialog = within(screen.getByRole("dialog"))
    await dialog.findByText("This will cost about $0.08.")
    press("Make overview", dialog)
    await dialog.findByText("This will cost about $0.20.")
    expect(dialog.getByRole("alert").textContent).toBe(error)
    expect(dialog.getByText(/^2 files have not been read yet/)).toBeTruthy()
    expect(calls.map((c) => c.method)).toEqual(["GET", "POST"])
    expect(refresh).not.toHaveBeenCalled()

    press("Make overview", dialog)
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2].body).toMatchObject({ shownUsd: 0.2 })
  })

  it("while writing: says so and refreshes every 5 s, then stops", () => {
    vi.useFakeTimers()
    const { rerender } = show(view({ state: "writing", finished: null }))
    expect(screen.getByRole("status").textContent).toBe("Writing the overview. This takes a few minutes.")
    expect(screen.queryByRole("button")).toBeNull()
    act(() => void vi.advanceTimersByTime(10_000))
    expect(refresh).toHaveBeenCalledTimes(2)
    rerender(<CourseOverview courseId="c1" overview={view()} />)
    act(() => void vi.advanceTimersByTime(10_000))
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it("failed: the reason, and Try again carries on through the same dialog", async () => {
    const calls = stubFetch({ ...COST, resumes: true })
    show(view({ state: "failed", reason: "The AI balance is empty.", finished: null }))
    expect(screen.getByRole("alert").textContent).toBe("The AI balance is empty.")
    press("Try again")
    const dialog = within(await screen.findByRole("dialog"))
    await dialog.findByText("This will cost about $0.08.")
    press("Make overview", dialog)
    await waitFor(() =>
      expect(calls.at(-1)).toMatchObject({ method: "POST", body: { mode: "resume", shownUsd: 0.08 } }),
    )
  })

  it("ready: the course first, then each module, with sources linked and gone ones not", () => {
    show(view())
    const text = document.body.textContent ?? ""
    const order = [
      "The whole course",
      "Key ideas",
      "Course point.",
      "Module 1",
      "Tests and exercises",
      "Module point.",
      "Rules of thumb",
      "Module 2",
      "Nothing in this module could be backed up by its files.",
      "Made on 18 Dec 2026.",
    ].map((t) => text.indexOf(t))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(screen.getAllByText("Key ideas")).toHaveLength(1)
    const links = screen.getAllByRole("link")
    expect(links).toHaveLength(3)
    expect(links[0].getAttribute("href")).toBe("/files/f1?page=4")
    expect(screen.getByText("Source removed").closest("a")).toBeNull()
    expect(text).toContain("3 lines were left out because your files did not back them up.")
    expect(text).toContain("1 file was not read yet when this was made.")
    expect(screen.getByRole("button", { name: "Make again" })).toBeTruthy()
  })

  it.each([
    ["failed", "It broke."],
    ["writing", "Writing the overview."],
  ] as const)("the last finished overview stays below the status while %s", (state, status) => {
    show(view({ state, reason: state === "failed" ? status : null }))
    const text = document.body.textContent ?? ""
    expect(text.indexOf(status)).toBeGreaterThan(-1)
    expect(text.indexOf("Course point.")).toBeGreaterThan(text.indexOf(status))
  })
})
