// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: (m: string) => toastError(m) } }))
const refresh = vi.fn()
const router = { refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { CourseTopics } from "@/components/admin/study/CourseTopics"
import { TopicPage } from "@/components/admin/study/TopicPage"
import type { TopicCourse, TopicPageView } from "@/lib/study/topic-page"
import { OWN_CLOCK, THERE, connectionBack, cutConnection } from "./connection"

const API = "/api/admin/study/topics/t1"
const MADE = "2026-12-18T10:05:00+00:00"
const course = (n: number, title = `Course ${n}`): TopicCourse => ({ id: `c${n}`, title, here: true })
const REMOVED = { id: "gone", title: "A course you removed", here: false }
const line = (text: string) => ({ text, sources: [{ label: "a.pdf, page 4", href: "/f1?page=4", pictureUrl: null }] })
type Finished = NonNullable<TopicPageView["finished"]>
const finished: Finished = {
  madeOn: "18 Dec 2026",
  droppedLines: 2,
  unreadFiles: 0,
  covered: true,
  generatedAt: MADE,
  checked: null,
  courses: [course(1), course(2)],
  says: [
    { course: course(1), lines: [line("One says.")] },
    { course: course(2), lines: [line("Two says.")] },
  ],
  agree: [{ ...line("Both say."), courses: ["Course 1", "Course 2"] }],
  differ: [
    {
      about: "how long to rest",
      sides: [
        { ...line("A week."), course: course(1) },
        { ...line("No rest."), course: course(2) },
      ],
    },
  ],
  handsOn: [{ course: course(2), lines: [line("Release it.")] }],
  refer: [{ ...line("Refer if numb."), courses: ["Course 2"] }],
}
const NONE = { says: [], agree: [], differ: [], handsOn: [], refer: [] }
const view = (over: Partial<Finished> = {}, run: Partial<TopicPageView> = {}): TopicPageView => ({
  state: "ready",
  reason: null,
  finished: { ...finished, ...over },
  ...run,
})
const topic = { id: "t1", title: "Serratus", area: "Shoulder", kept: true }
const NO_FLAGS = { flags: null, referGap: false }
const show = (v: TopicPageView | null, outOfDate = false, over: Partial<Parameters<typeof TopicPage>[0]> = {}) =>
  render(<TopicPage topic={topic} view={v} outOfDate={outOfDate} {...NO_FLAGS} {...over} />)
const section = (name: string) => within(screen.getByRole("heading", { level: 2, name }).closest("section")!)
const headings = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)
const press = (name: string, where: { getByRole: typeof screen.getByRole } = screen) =>
  fireEvent.click(where.getByRole("button", { name }))

function stubFetch(reply: (method: string) => Response) {
  const calls: { method: string; url: string; body: unknown }[] = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (method === "OPTIONS") return THERE()
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return reply(method)
  })
  return calls
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the sections", () => {
  it("are in their order, each point with its courses and its sources", () => {
    show(view())
    expect(headings()).toEqual([
      "What your courses say",
      "Where they agree",
      "Where they differ",
      "Hands-on options",
      "When to refer on",
    ])
    const says = section("What your courses say")
    expect(says.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Course 1", "Course 2"])
    const agree = section("Where they agree")
    expect(within(agree.getByRole("list", { name: "Courses" })).getAllByRole("listitem")).toHaveLength(2)
    expect(agree.getByRole("link", { name: "a.pdf, page 4" })).toBeTruthy()
    const differ = section("Where they differ")
    expect(differ.getByRole("heading", { level: 3 }).textContent).toBe("how long to rest")
    const sides = differ.getAllByRole("heading", { level: 4 }).map((h) => h.parentElement!)
    expect(sides.map((s) => s.textContent)).toEqual(["Course 1A week.a.pdf, page 4", "Course 2No rest.a.pdf, page 4"])
    // Neither looks like the winner.
    expect(sides[0].className).toBe(sides[1].className)
    expect(section("Hands-on options").getByRole("heading", { level: 3 }).textContent).toBe("Course 2")
    expect(section("When to refer on").getByText("Refer if numb.")).toBeTruthy()
    expect(document.body.textContent).toContain("2 lines were left out because your files did not back them up.")
  })

  it("every line can be flagged, a side of a difference too, and a flagged one shows its note", () => {
    show(view(), false, { flags: { outputId: "o1", lines: { "No rest.": "It says 2 days." } } })
    const flagged = screen.getAllByRole("button", { name: /^This reads wrong: / })
    expect(flagged.map((b) => b.getAttribute("aria-label")!.replace("This reads wrong: ", ""))).toEqual([
      "One says.",
      "Two says.",
      "Both say.",
      "A week.",
      "Release it.",
      "Refer if numb.",
    ])
    const differ = section("Where they differ")
    expect(differ.getByRole("button", { name: "Flagged as wrong: No rest." })).toBeTruthy()
    expect(differ.getByText("It says 2 days.")).toBeTruthy()
  })

  it("when to refer on, empty: a link to the list of gaps, only when it is on it", () => {
    show(view({ refer: [] }), false, { referGap: true })
    const refer = () => section("When to refer on")
    expect(refer().getByRole("link", { name: "It is on your list of gaps" }).getAttribute("href")).toBe(
      "/admin/study/gaps",
    )
    cleanup()
    show(view({ refer: [] }))
    expect(refer().queryByRole("link")).toBeNull()
    cleanup()
    // An open gap of the page before this one: this one does say it.
    show(view(), false, { referGap: true })
    expect(refer().queryByRole("link", { name: /list of gaps/ })).toBeNull()
  })

  it("say so in one line when they are empty", () => {
    show(view({ ...NONE, agree: finished.agree }))
    expect(section("What your courses say").getByText("What they say is in the sections below.")).toBeTruthy()
    expect(section("Where they differ").getByText("We found nothing your courses disagree on.")).toBeTruthy()
    expect(section("Hands-on options").getByText(/don't give any hands-on options/)).toBeTruthy()
    expect(section("When to refer on").getByText("Your courses don't say when to refer this on.")).toBeTruthy()
  })
  it("and when nothing is agreed on", () => {
    show(view({ agree: [] }))
    expect(section("Where they agree").getByText("We found nothing that two of your courses both say.")).toBeTruthy()
  })

  it("one course: that is said once, with no agree or differ section", () => {
    show(view({ ...NONE, courses: [course(1)], says: finished.says.slice(0, 1) }))
    expect(headings()).toEqual(["What your courses say", "Hands-on options", "When to refer on"])
    expect(screen.getAllByText(/Only one of your courses covers this/)).toHaveLength(1)
  })

  it("no course: one line, no sections, and nothing to check", () => {
    show(view({ ...NONE, covered: false, courses: [] }))
    expect(screen.getByText("None of your courses cover this yet.")).toBeTruthy()
    expect(screen.queryAllByRole("heading", { level: 2 })).toEqual([])
    expect(screen.queryByText("Not checked yet")).toBeNull()
  })

  it("a deleted course keeps its points, and is no link", () => {
    show(view({ courses: [course(1), REMOVED], says: [{ course: REMOVED, lines: [line("Still here.")] }] }))
    expect(section("What your courses say").getByText("A course you removed")).toBeTruthy()
    expect(screen.getByText("Still here.")).toBeTruthy()
    expect(screen.queryByRole("link", { name: "A course you removed" })).toBeNull()
    expect(screen.getByRole("link", { name: "Course 1" }).getAttribute("href")).toBe("/admin/study/courses/c1")
  })

  it("six courses, one with a title of 200 characters in one word: three across at most, and titles can break", () => {
    const six = [1, 2, 3, 4, 5].map((n) => course(n)).concat(course(6, "x".repeat(200)))
    show(view({ courses: six, says: six.map((c) => ({ course: c, lines: [line(`Says ${c.id}.`)] })) }))
    const titles = section("What your courses say").getAllByRole("heading", { level: 3 })
    expect(titles).toHaveLength(6)
    expect(titles[5].className).toContain("wrap-anywhere")
    const grid = titles[0].parentElement!.parentElement!.className
    expect(grid).toContain("xl:grid-cols-3")
    expect(grid).not.toMatch(/grid-cols-[4-9]/)
  })
})

describe("making the page", () => {
  it("asks to go ahead, then starts it with the cost it was opened at", async () => {
    const cost = { estimate: { usd: 0.25, label: "up to about $0.25" }, unreadFiles: 1, resumes: false }
    const calls = stubFetch((m) => new Response(JSON.stringify(m === "GET" ? cost : {})))
    show(null)
    press("Make page")
    const dialog = within(screen.getByRole("dialog", { name: "Make page" }))
    await dialog.findByText("Do you want to go ahead?")
    press("Make page", dialog)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(calls).toEqual([
      { method: "GET", url: `${API}/generate`, body: undefined },
      { method: "POST", url: `${API}/generate`, body: { mode: "new", confirm: true, shownUsd: 0.25 } },
    ])
  })

  it("while it is made again the old page and its check stay, and the page refreshes", async () => {
    vi.useFakeTimers()
    stubFetch(THERE)
    show(view({ checked: { on: "18 December 2026", by: "you" } }, { state: "writing" }), true)
    expect(screen.getByRole("status").textContent).toContain("Writing this page.")
    expect(screen.getByText("One says.")).toBeTruthy()
    expect(screen.getByText("Checked by you on 18 December 2026")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  // A screen reader says only what changes in one that is already there, not one that appears with its words.
  it("says it is being written, and then why it failed, in lines that were on the page before", () => {
    const { rerender } = show(view())
    const status = screen.getByRole("status")
    const alert = screen.getByRole("alert")
    expect([status.textContent, alert.textContent]).toEqual(["", ""])
    rerender(<TopicPage topic={topic} view={view({}, { state: "writing" })} outOfDate={false} {...NO_FLAGS} />)
    expect(screen.getByRole("status")).toBe(status)
    expect(status.textContent).toContain("Writing this page.")
    rerender(
      <TopicPage
        topic={topic}
        view={view({}, { state: "failed", reason: "It broke." })}
        outOfDate={false}
        {...NO_FLAGS}
      />,
    )
    expect(screen.getByRole("alert")).toBe(alert)
    expect([status.textContent, alert.textContent]).toEqual(["", "It broke."])
  })

  it("cannot be marked as checked while it is made again", () => {
    show(view({}, { state: "writing" }))
    expect(screen.getByText("Not checked yet")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Mark as checked" })).toBeNull()
  })

  it("after that failed they stay too, under the reason and Try again", () => {
    show(view({ checked: { on: "18 December 2026", by: "you" } }, { state: "failed", reason: "It broke." }))
    expect(screen.getByRole("alert").textContent).toBe("It broke.")
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
    expect(screen.getByText("One says.")).toBeTruthy()
    expect(screen.getByText("Checked by you on 18 December 2026")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy()
  })

  it("out of date: says so, with one button to make it again", () => {
    show(view(), true)
    expect(screen.getByText("Your files have changed since this was made.")).toBeTruthy()
    expect(screen.getAllByRole("button", { name: "Make again" })).toHaveLength(1)
  })
})

describe("the check", () => {
  it("is sent for the text on the screen, and can be undone", async () => {
    const calls = stubFetch(() => new Response(null, { status: 204 }))
    const { rerender } = show(view())
    expect(screen.getByText("Not checked yet")).toBeTruthy()
    press("Mark as checked")
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    const checked = view({ checked: { on: "18 December 2026", by: "Sam Lee" } })
    rerender(<TopicPage topic={topic} view={checked} outOfDate={false} {...NO_FLAGS} />)
    expect(screen.getByText("Checked by Sam Lee on 18 December 2026")).toBeTruthy()
    expect(screen.queryByText("Not checked yet")).toBeNull()
    press("Undo")
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2))
    expect(calls).toEqual([
      { method: "PUT", url: `${API}/checked`, body: { generated_at: MADE } },
      { method: "DELETE", url: `${API}/checked`, body: { generated_at: MADE } },
    ])
    expect(toastError).not.toHaveBeenCalled()
  })

  it("refused because the page was made again: says why, and shows the new one", async () => {
    stubFetch(() => new Response(JSON.stringify({ error: "Made again." }), { status: 409 }))
    show(view())
    press("Mark as checked")
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Made again."))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
  })

  // A refresh that cannot reach the server takes the whole page away, and the browser's error page comes instead.
  it.each([
    ["Mark as checked", view()],
    ["Undo", view({ checked: { on: "18 December 2026", by: "you" } })],
  ])("when nothing arrives %s says so, leaves the page, and shows how it is afterwards", async (name, shown) => {
    vi.useFakeTimers(OWN_CLOCK)
    const looked = cutConnection()
    show(shown)
    press(name)
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    expect(toastError).toHaveBeenCalledWith("No answer came back. Check your connection, then try again.")
    expect(refresh).not.toHaveBeenCalled()
    await looked()
    expect(refresh).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name })).toHaveProperty("disabled", false)
    await connectionBack()
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe("Topics in this course", () => {
  it("links to each, and is not there when there are none", () => {
    const { container, rerender } = render(<CourseTopics topics={[]} />)
    expect(container.innerHTML).toBe("")
    rerender(<CourseTopics topics={[{ id: "t1", title: "Serratus" }]} />)
    expect(screen.getByRole("heading", { name: "Topics in this course" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Serratus" }).getAttribute("href")).toBe("/admin/study/topics/t1")
  })
})
