// @vitest-environment jsdom
import { STUDY_BODY_AREAS } from "@/lib/study/body-areas"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const toast = { success: vi.fn(), error: vi.fn() }
vi.mock("sonner", () => ({
  toast: {
    success: (m: string) => toast.success(m),
    error: (m: string) => toast.error(m),
  },
}))
const refresh = vi.fn()
const router = { refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { TopicsPanel } from "@/components/admin/study/TopicsPanel"
import type { TopicView } from "@/lib/study/topic-view"
import { OWN_CLOCK, THERE, connectionBack, cutConnection } from "./connection"
import { withKeyboard } from "./keyboard"

const API = "/api/admin/study/topics"
const base = { typed: false, courses: ["Shoulder rehab"], page: "none" as const, outOfDate: false }
const SUGGESTED: TopicView = { ...base, id: "t1", title: "ACL tear", area: "knee", kept: false }
const KEPT: TopicView = { ...base, id: "t2", title: "Loading plan", area: null, kept: true }
const TYPED: TopicView = { ...KEPT, id: "t3", title: "My topic", typed: true, courses: [] }

function stubFetch(replies: Record<string, () => Response>) {
  const calls: { method: string; url: string; body: unknown }[] = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (method === "OPTIONS") return THERE()
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return (replies[method] ?? (() => new Response("{}")))()
  })
  return calls
}
const json =
  (body: object, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status })
const press = (name: string, where: { getByRole: typeof screen.getByRole } = screen) =>
  fireEvent.click(where.getByRole("button", { name }))
const show = (topics: TopicView[], anyRead = true) =>
  render(<TopicsPanel areas={[...STUDY_BODY_AREAS]} topics={topics} anyRead={anyRead} />)

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe("the list", () => {
  it("groups by body area and tells a suggestion from a kept topic", () => {
    show([SUGGESTED, KEPT])
    const headings = screen.getAllByRole("rowheader").map((h) => h.textContent)
    expect(headings).toEqual(["Knee", "General"])
    const row = (name: string) => within(screen.getByText(name).closest("tr")!)
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Topic",
      "Courses",
      "Keep or remove",
    ])
    expect(row("ACL tear").queryByText("Knee")).toBeNull()
    expect(row("ACL tear").getByText("Suggested")).toBeTruthy()
    expect(row("ACL tear").getByRole("button", { name: "Keep ACL tear" })).toBeTruthy()
    expect(row("Loading plan").getByText("Kept")).toBeTruthy()
    expect(row("Loading plan").queryByRole("button", { name: /^Keep/ })).toBeNull()
  })

  it("shows one body area, and says so when it has none", () => {
    show([SUGGESTED, KEPT])
    const filter = screen.getByLabelText("Show one body area")
    fireEvent.change(filter, { target: { value: "general" } })
    expect(screen.queryByText("ACL tear")).toBeNull()
    expect(screen.getByText("Loading plan")).toBeTruthy()
    fireEvent.change(filter, { target: { value: "hip" } })
    expect(screen.getByText("No topics for this body area yet.")).toBeTruthy()
  })

  it("with nothing read, the button is off and says why", () => {
    show([], false)
    const button = screen.getByRole("button", { name: "Suggest topics" })
    expect(button).toHaveProperty("disabled", true)
    // He may have no course at all yet.
    expect(document.getElementById(button.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Topics are suggested from your files, and none have been read yet. On the Courses tab, open a course to see how its files are doing.",
    )
  })

  it("with courses read and no topics yet, says what to press", () => {
    show([])
    expect(screen.getByText(/Press Suggest topics to find them/)).toBeTruthy()
  })
})

// T3
it("says by the name that he added it, and under Courses only what is about courses", () => {
  show([KEPT, TYPED, { ...TYPED, id: "t4", title: "Found", page: "ready", courses: ["Neck basics"] }])
  const cells = (name: string) =>
    [...screen.getByRole("link", { name }).closest("tr")!.querySelectorAll("td")].slice(0, 2).map((c) => c.textContent)
  // On a phone the courses are under the name, so the first cell has them as well.
  const [soon, found] = ["Shown when its page is written", "Neck basics"]
  expect(cells("Loading plan")).toEqual(["Loading planKeptNot written yetShoulder rehab", "Shoulder rehab"])
  expect(cells("My topic")).toEqual([`My topicKeptAdded by youNot written yet${soon}`, soon])
  expect(cells("Found")).toEqual([`FoundKeptAdded by youPage ready${found}`, found])
})

describe("how each page stands", () => {
  it("every topic opens its page, and only a kept one says how that stands", () => {
    const kept = (id: string, over: Partial<TopicView>) => ({ ...KEPT, id, title: id, ...over })
    show([
      SUGGESTED,
      kept("a", { page: "ready" }),
      kept("b", { page: "ready", outOfDate: true }),
      kept("c", { page: "writing" }),
      kept("d", { page: "failed" }),
      kept("e", { page: "none" }),
    ])
    const said = (name: string) => screen.getByRole("link", { name }).parentElement!.textContent
    expect(said("ACL tear")).toBe("ACL tearSuggested")
    expect(said("a")).toBe("aKeptPage ready")
    expect(said("b")).toBe("bKeptPage readyOut of date")
    expect(said("c")).toBe("cKeptBeing written")
    expect(said("d")).toBe("dKeptCould not be written")
    expect(said("e")).toBe("eKeptNot written yet")
    expect(screen.getByRole("link", { name: "ACL tear" }).getAttribute("href")).toBe("/admin/study/topics/t1")
  })

  // T4: a name in bold looked like the body area above it, which opens nothing.
  it("every row ends with an arrow that opens the topic too, and is one link to a screen reader and to Tab", () => {
    show([SUGGESTED, KEPT])
    for (const { id, title } of [SUGGESTED, KEPT]) {
      const name = screen.getByRole("link", { name: title })
      const row = name.closest("tr")!
      expect(within(row).getAllByRole("link")).toEqual([name])
      expect(name.className).toContain("hover:underline")
      const arrow = row.querySelector("td:last-child svg.lucide-chevron-right")!.closest("a")!
      expect(arrow.getAttribute("href")).toBe(`/admin/study/topics/${id}`)
      expect(arrow.tabIndex).toBe(-1)
      // The last thing in the row: after Keep and Remove.
      const pressable = [...row.querySelectorAll("a, button")]
      expect(pressable.at(-1)).toBe(arrow)
    }
  })

  // T2: the badge alone did not say what was out of date, or what to press.
  it("Out of date says on hover what changed and what fixes it; no other badge has a note", () => {
    show([
      { ...KEPT, id: "b", title: "b", page: "ready", outOfDate: true },
      { ...KEPT, id: "a", title: "a", page: "ready" },
    ])
    expect(screen.getByText("Out of date").getAttribute("title")).toBe(
      "Your courses changed since this page was made. Open it and press Make again.",
    )
    expect(screen.getAllByText("Page ready").map((b) => b.getAttribute("title"))).toEqual([null, null])
  })

  it("an uncovered topic reads Not covered", () => {
    show([{ ...KEPT, id: "u", title: "Hip flexor strain", page: "uncovered" }])
    const said = screen.getByRole("link", { name: "Hip flexor strain" }).parentElement!.textContent
    expect(said).toBe("Hip flexor strainKeptNot covered")
    expect(said).not.toContain("Page ready")
  })

  it("refreshes while one is being written", async () => {
    vi.useFakeTimers()
    stubFetch({})
    show([{ ...KEPT, page: "writing" }])
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(refresh).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})

describe("keep and remove", () => {
  it("keeps and removes a suggestion at once", async () => {
    const calls = stubFetch({ DELETE: () => new Response(null, { status: 204 }) })
    show([SUGGESTED])
    press("Keep ACL tear")
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Topic kept"))
    press("Remove ACL tear")
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Topic removed"))
    expect(calls).toEqual([
      { method: "PATCH", url: `${API}/t1`, body: { status: "kept" } },
      { method: "DELETE", url: `${API}/t1`, body: undefined },
    ])
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it.each([
    [KEPT, /will not be suggested again/],
    [TYPED, /^This takes it off your list. You can add it again.$/],
    // There never was a page to lose.
    [{ ...TYPED, page: "failed" as const }, /^This takes it off your list. You can add it again.$/],
    // Its page goes with it, for good: a typed topic is deleted, not put aside.
    [{ ...TYPED, page: "ready" as const }, /Its page is deleted too, with every line you flagged as wrong/],
    [{ ...TYPED, page: "uncovered" as const }, /its page has to be made again/],
  ])("asks before it removes a kept one", async (topic, words) => {
    const calls = stubFetch({ DELETE: () => new Response(null, { status: 204 }) })
    show([topic])
    press(`Remove ${topic.title}`)
    const box = within(screen.getByRole("alertdialog"))
    expect(box.getByText(words)).toBeTruthy()
    expect(calls).toEqual([])
    press("Remove", box)
    await waitFor(() => expect(calls).toEqual([{ method: "DELETE", url: `${API}/${topic.id}`, body: undefined }]))
  })
})

// The list moved under his finger, so a quick second press was on another topic.
describe("nothing moves when he keeps or removes one", () => {
  const rows = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((r) => r.querySelector("th, td")!.firstElementChild?.textContent ?? r.textContent)
  const [A, B] = ["a", "b"].map((id): TopicView => ({ ...SUGGESTED, id, title: id }))
  const heightOf = (name: string) => screen.getByText(name).closest("tr")!.style.height
  // What a browser measures. On a phone the words of a row are taller than its buttons, so it can't be worked out.
  beforeEach(() => void vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(169))
  afterEach(() => void vi.restoreAllMocks())

  it("a removed one leaves its line in its place, with nothing to press, until the list is a new one", async () => {
    stubFetch({
      DELETE: () => new Response(null, { status: 204 }),
      POST: json({ restored: false }),
    })
    const page = show([A, B])
    press("Remove a")
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Topic removed"))
    const draw = (topics: TopicView[]) =>
      page.rerender(<TopicsPanel areas={[...STUDY_BODY_AREAS]} topics={topics} anyRead />)
    draw([B])
    expect(rows()).toEqual(["Knee", "aRemoved", "bSuggested"])
    expect([heightOf("a"), heightOf("b")]).toEqual(["169px", ""])
    expect(within(screen.getByText("a").closest("tr")!).queryAllByRole("button")).toEqual([])
    expect(within(screen.getByText("a").closest("tr")!).queryAllByRole("link")).toEqual([])

    press("Add a topic")
    fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "a" } })
    press("Add topic")
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Topic added"))
    draw([{ ...A, id: "a2", kept: true }, B])
    expect(rows()).toEqual(["Knee", "aKeptNot written yet", "bSuggested"])
  })

  it("the line of a removed one says where it was found, and promises no page", async () => {
    stubFetch({ DELETE: () => new Response(null, { status: 204 }) })
    show([A, TYPED])
    expect(screen.getAllByText("Shown when its page is written")).toHaveLength(2)
    press("Remove a")
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    press(`Remove ${TYPED.title}`)
    press("Remove", within(screen.getByRole("alertdialog")))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2))
    expect(screen.getByText(TYPED.title).className).toContain("line-through")
    expect(screen.queryByText("Shown when its page is written")).toBeNull()
    expect(screen.getAllByText(A.courses.join(", "))).toHaveLength(2)
  })

  // On a computer the widths followed the words, so a row of another topic could take a line more.
  it("the columns do not follow the words in them", () => {
    show([A])
    expect(screen.getByRole("table").className).toContain("md:table-fixed")
  })

  it("one that could not be removed stays as it was", async () => {
    stubFetch({ DELETE: json({ error: "No." }, 500) })
    show([A, B])
    press("Remove a")
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(rows()).toEqual(["Knee", "aSuggested", "bSuggested"])
  })

  // On a phone Keep is above Remove. Without its room Remove moved up to where Keep was; and the badge of the page that
  // a kept topic has took a line more, so the next row moved down.
  it("a kept one is as tall as it was, with Remove where it was, until he opens the page again", async () => {
    stubFetch({})
    const page = show([A, B])
    press("Keep a")
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Topic kept"))
    page.rerender(<TopicsPanel areas={[...STUDY_BODY_AREAS]} topics={[{ ...A, kept: true }, B]} anyRead />)
    const room = screen.getByRole("button", { name: "Remove a" }).previousElementSibling!
    expect([room.tagName, room.className, room.textContent]).toEqual(["SPAN", "h-11 md:hidden", ""])
    expect(rows()).toEqual(["Knee", "aKept", "bSuggested"])
    expect([heightOf("a"), heightOf("b")]).toEqual(["169px", ""])
    page.unmount()
    show([{ ...A, kept: true }, B])
    expect(rows()).toEqual(["Knee", "aKeptNot written yet", "bSuggested"])
    expect(heightOf("a")).toBe("")
  })
})

describe("where the keyboard is when the button has gone", () => {
  const topic = (id: string, kept: boolean): TopicView => ({ ...SUGGESTED, id, title: id, kept })
  const A = topic("a", true)
  const [B, C, D] = ["b", "c", "d"].map((id) => topic(id, false))
  const button = (name: string) => screen.getByRole("button", { name })
  let page: ReturnType<typeof show>
  async function leaves(name: string, topics: TopicView[], sure = false) {
    button(name).focus()
    await act(async () => press(name))
    if (sure) {
      const yes = within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" })
      yes.focus()
      await act(async () => void fireEvent.click(yes))
    }
    page.rerender(<TopicsPanel areas={[...STUDY_BODY_AREAS]} topics={topics} anyRead />)
    expect(screen.queryByRole("button", { name })).toBeNull()
  }
  beforeEach(() => {
    stubFetch({ DELETE: () => new Response(null, { status: 204 }) })
    withKeyboard()
  })
  afterEach(() => void vi.restoreAllMocks())

  it("Keep: on the next topic to keep, else the one before, else the filter", async () => {
    page = show([A, B, C, D])
    await leaves("Keep c", [A, B, { ...C, kept: true }, D])
    expect(document.activeElement).toBe(button("Keep d"))
    await leaves("Keep d", [A, B, { ...C, kept: true }, { ...D, kept: true }])
    expect(document.activeElement).toBe(button("Keep b"))
    await leaves("Keep b", [A, { ...B, kept: true }, { ...C, kept: true }, { ...D, kept: true }])
    expect(document.activeElement).toBe(screen.getByLabelText("Show one body area"))
  })

  it("Remove: on Remove of the next topic, also for a kept one, which asks first", async () => {
    page = show([A, B, C, D])
    await leaves("Remove c", [A, B, D])
    expect(document.activeElement).toBe(button("Remove d"))
    await leaves("Remove a", [B, D], true)
    expect(document.activeElement).toBe(button("Remove b"))
    await leaves("Remove d", [B])
    expect(document.activeElement).toBe(button("Remove b"))
    await leaves("Remove b", [])
    expect(document.activeElement).toBe(screen.getByLabelText("Show one body area"))
  })
})

describe("suggesting", () => {
  const cost = json({ estimate: { usd: 0.02, label: "up to about $0.02" } })
  async function accept() {
    press("Suggest topics")
    const box = within(screen.getByRole("dialog"))
    await box.findByText("Do you want to go ahead?")
    press("Suggest topics", box)
  }

  it("asks to go ahead, shows no price, and sends nothing before the yes", async () => {
    const calls = stubFetch({ GET: cost, POST: json({ added: 1, problem: null }) })
    show([])
    press("Suggest topics")
    const box = within(screen.getByRole("dialog"))
    await box.findByText("Do you want to go ahead?")
    expect(calls).toEqual([{ method: "GET", url: `${API}/suggest`, body: undefined }])
    expect(screen.getByRole("dialog").textContent).not.toMatch(/\$|cost|price/i)
    press("Suggest topics", box)
    expect(box.getByText(/Reading your courses/)).toBeTruthy()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 new topic suggested"))
    expect(calls[1]).toEqual({ method: "POST", url: `${API}/suggest`, body: { confirm: true, shownUsd: 0.02 } })
    expect(screen.queryByRole("dialog")).toBeNull()
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
  })

  // A refresh that cannot reach the server takes the whole page away, and the browser's error page comes instead.
  it("when nothing arrives it says so, leaves the page, and shows the list once the connection is back", async () => {
    vi.useFakeTimers(OWN_CLOCK)
    stubFetch({ GET: cost })
    show([SUGGESTED])
    press("Suggest topics")
    const box = within(screen.getByRole("dialog"))
    await box.findByText("Do you want to go ahead?")
    const looked = cutConnection()
    press("Suggest topics", box)
    // The server goes on without us, for a minute or two.
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The connection was lost, so we can't say if it worked. Wait a few minutes, refresh this page and look before you press it again.",
    )
    expect(refresh).not.toHaveBeenCalled()
    await looked()
    expect(refresh).not.toHaveBeenCalled()
    await connectionBack()
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      "some areas failed",
      json({ added: 3, problem: "Some areas could not be read: Knee. Press Try again." }),
      /Some areas/,
    ],
    [
      "all failed",
      json({ error: "The AI balance is empty. Top it up, then press Try again." }, 502),
      /balance is empty/,
    ],
  ])("when %s, says so on the page, and Try again asks again", async (_name, POST, words) => {
    stubFetch({ GET: cost, POST })
    show([])
    await accept()
    expect((await screen.findByRole("alert")).textContent).toMatch(words)
    press("Try again")
    expect(await within(screen.getByRole("dialog")).findByText("Do you want to go ahead?")).toBeTruthy()
  })

  // The host gave up waiting. The areas may still be read, and that costs money.
  it("when the host fails with its own page, it can't say if it worked either", async () => {
    stubFetch({ GET: cost, POST: () => new Response("<html>", { status: 504 }) })
    show([])
    await accept()
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /^The connection was lost, so we can't say if it worked\./,
    )
  })

  it("says when there was nothing new", async () => {
    stubFetch({ GET: cost, POST: json({ added: 0, problem: null }) })
    show([])
    await accept()
    expect(await screen.findByText("There is nothing new to suggest from your courses.")).toBeTruthy()
    expect(screen.getByRole("alert").textContent).toBe("")
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  // A screen reader says only what changes in one that is already there, not one that appears with its words.
  it.each([
    ["nothing new", json({ added: 0, problem: null }), "status", "There is nothing new to suggest from your courses."],
    [
      "a problem",
      json({ added: 3, problem: "Some areas could not be read." }),
      "alert",
      "Some areas could not be read.",
    ],
  ] as const)("says %s in the line that was on the page before", async (_what, POST, role, words) => {
    stubFetch({ GET: cost, POST })
    show([])
    const line = screen.getByRole(role)
    expect(line.textContent).toBe("")
    await accept()
    await waitFor(() => expect(line.textContent).toBe(words))
    expect(screen.getByRole(role)).toBe(line)
  })
})

describe("adding one", () => {
  async function add(reply: () => Response) {
    const calls = stubFetch({ POST: reply })
    show([])
    press("Add a topic")
    const box = within(screen.getByRole("dialog"))
    expect(box.getByRole("button", { name: "Add topic" })).toHaveProperty("disabled", true)
    fireEvent.change(box.getByLabelText("Topic"), { target: { value: "Groin strain" } })
    fireEvent.change(box.getByLabelText("Body area (optional)"), { target: { value: "hip" } })
    // On the dialog from the start, so a screen reader says what is put in it.
    const alert = box.getByRole("alert")
    expect(alert.textContent).toBe("")
    press("Add topic", box)
    await waitFor(() =>
      expect(calls).toEqual([{ method: "POST", url: API, body: { title: "Groin strain", body_area: "hip" } }]),
    )
    return { box, alert }
  }

  it.each([
    [false, "Topic added"],
    [true, "You removed this before. It is back in your list."],
  ])("sends the name and the area; restored %s", async (restored, words) => {
    await add(json({ restored }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(words))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("keeps what was typed when it is already there, and says so", async () => {
    const { box, alert } = await add(json({ error: `"Groin strain" is already in your list.` }, 409))
    await waitFor(() => expect(alert.textContent).toBe(`"Groin strain" is already in your list.`))
    expect(box.getByRole("alert")).toBe(alert)
    expect(box.getByLabelText("Topic")).toHaveProperty("value", "Groin strain")
  })
})
