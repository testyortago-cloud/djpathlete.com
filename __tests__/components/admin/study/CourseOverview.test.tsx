// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { StrictMode, type ComponentProps } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a) } }))
const refresh = vi.fn()
const router = { refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => <a data-by-next="" {...props} /> }))

import { CourseOverview } from "@/components/admin/study/CourseOverview"
import { GoToPlace } from "@/components/admin/study/GoToPlace"
import type { AudioView } from "@/lib/study/audio-view"
import { COST_CHANGED } from "@/lib/study/estimate"
import type { OverviewChange } from "@/lib/study/overview-changes"
import type { OverviewView } from "@/lib/study/overview-view"
import type { ReportView } from "@/lib/study/report-view"
import { OWN_CLOCK, THERE, connectionBack, cutConnection } from "./connection"

const URL = "/api/admin/study/courses/c1/generate"
const line = (text: string, label = "a.pdf, page 4", href: string | null = "/files/f1?page=4") => ({
  text,
  sources: [{ label, href, pictureUrl: null as string | null }],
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
const BASE = {
  courseId: "c1",
  courseTitle: "Shoulder rehab",
  audio: null,
  flags: { overview: null, report: null, audio: null },
  files: null,
  fileCount: 3,
  filesNeedHim: false,
}
const show = (overview: OverviewView | null, changes: OverviewChange[] = []) =>
  render(<CourseOverview {...BASE} overview={overview} changes={changes} report={null} reportChanges={[]} />)

function stubFetch(cost: object, postReply: Response = new Response("{}")) {
  const calls: { method: string; url: string; body: unknown }[] = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (method === "OPTIONS") return THERE()
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return method === "GET" ? new Response(JSON.stringify(cost)) : postReply.clone()
  })
  return calls
}
const COST = { estimate: { usd: 0.08, label: "up to about $0.08" }, unreadFiles: 6, resumes: false }
const press = (name: string, within_: { getByRole: typeof screen.getByRole } = screen) =>
  fireEvent.click(within_.getByRole("button", { name }))

beforeEach(() => {
  vi.clearAllMocks()
  // The tab he last opened on a course is kept for the browser tab: each test starts with none.
  sessionStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("CourseOverview", () => {
  it("with none yet: says what it does, then asks to go ahead, shows no price, and sends nothing before the yes", async () => {
    const calls = stubFetch(COST)
    show(null)
    expect(screen.getByText(/A short summary of each module/)).toBeTruthy()
    expect(calls).toEqual([])
    press("Make overview")
    const dialog = within(screen.getByRole("dialog"))
    expect(dialog.getByText("One moment…")).toBeTruthy()
    expect(dialog.getByRole("button", { name: "Make overview" })).toHaveProperty("disabled", true)
    await dialog.findByText("Do you want to go ahead?")
    expect(dialog.getByText("6 files have not been read yet, so they will not be in it.")).toBeTruthy()
    expect(screen.getByRole("dialog").textContent).not.toMatch(/\$|cost|price/i)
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
    await screen.findByText("Do you want to go ahead?")
    expect(screen.queryByText(/not been read yet/)).toBeNull()
  })

  it("shows why it cannot be made, and cannot be accepted", async () => {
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
    await screen.findByText("Do you want to go ahead?")
    press("Make overview", within(screen.getByRole("dialog")))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Already being written.", { duration: 10_000 }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  // A refresh that cannot reach the server takes the whole page away, and the browser's error page comes instead.
  it("when nothing arrives it says so, leaves the page, and shows how it stands once the connection is back", async () => {
    vi.useFakeTimers(OWN_CLOCK)
    stubFetch(COST)
    show(null)
    press("Make overview")
    await screen.findByText("Do you want to go ahead?")
    const looked = cutConnection()
    press("Make overview", within(screen.getByRole("dialog")))
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    // It may have started all the same, and a second one is paid for too. So not "try again".
    expect(toastError.mock.calls[0][0]).toBe(
      "The connection was lost, so we can't say if it started. Once you are back online, refresh this page and look before you press it again.",
    )
    expect(refresh).not.toHaveBeenCalled()
    await looked()
    expect(refresh).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Make overview" })).toBeTruthy()
    await connectionBack()
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("when it would now cost more, the dialog stays, says something changed, and needs another press", async () => {
    const error = COST_CHANGED
    const now = { error, estimate: { usd: 0.2, label: "up to about $0.20" }, unreadFiles: 2, resumes: false }
    const calls = stubFetch(COST, new Response(JSON.stringify(now), { status: 409 }))
    show(null)
    press("Make overview")
    const dialog = within(screen.getByRole("dialog"))
    await dialog.findByText("Do you want to go ahead?")
    press("Make overview", dialog)
    expect((await dialog.findByRole("alert")).textContent).toBe(error)
    expect(screen.getByRole("dialog").textContent).not.toMatch(/\$|cost|price/i)
    expect(dialog.getByText(/^2 files have not been read yet/)).toBeTruthy()
    expect(calls.map((c) => c.method)).toEqual(["GET", "POST"])
    expect(refresh).not.toHaveBeenCalled()

    press("Make overview", dialog)
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2].body).toMatchObject({ shownUsd: 0.2 })
  })

  it("while writing: says so and refreshes every 5 s, then stops", async () => {
    vi.useFakeTimers()
    stubFetch(COST)
    const { rerender } = show(view({ state: "writing", finished: null }))
    expect(screen.getByRole("status").textContent).toBe("Writing the overview. This takes a few minutes.")
    expect(screen.queryByRole("button")).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(refresh).toHaveBeenCalledTimes(2)
    rerender(<CourseOverview {...BASE} overview={view()} changes={[]} report={null} reportChanges={[]} />)
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it("failed: the reason, and Try again carries on through the same dialog", async () => {
    const calls = stubFetch({ ...COST, resumes: true })
    show(view({ state: "failed", reason: "The AI balance is empty.", finished: null }))
    expect(screen.getByRole("alert").textContent).toBe("The AI balance is empty.")
    press("Try again")
    const dialog = within(await screen.findByRole("dialog"))
    await dialog.findByText("Do you want to go ahead?")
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

describe("the picture beside a point", () => {
  const PICTURE = "/api/admin/study/passages/p1/picture"
  const sources = [
    { label: "Source removed", href: null, pictureUrl: null },
    { label: "notes.docx", href: "/files/f0", pictureUrl: null },
    { label: "Serratus.pdf, page 4", href: "/files/f1?page=4", pictureUrl: PICTURE },
    { label: "Other.pdf, page 1", href: "/files/f2?page=1", pictureUrl: "/api/admin/study/passages/p2/picture" },
  ]
  const showPoint = (from = sources) => {
    const course = [{ key: "key_ideas", lines: [{ text: "Reach, then round.", sources: from }] }]
    return show(view({ finished: { ...finished, course, modules: [] } }))
  }
  const pictureButton = () => screen.queryByRole("button", { name: /^Enlarge/ })

  it("sits in a list that Safari still calls a list", () => {
    showPoint()
    expect(screen.getByRole("list").getAttribute("role")).toBe("list")
  })

  it("is that of the first source that has one, loaded when it is near, and named by its button", () => {
    showPoint()
    const buttons = screen.getAllByRole("button", { name: /^Enlarge/ })
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Enlarge: Serratus.pdf, page 4"])
    const img = buttons[0].querySelector("img")!
    expect(img.getAttribute("src")).toBe(PICTURE)
    expect(img.getAttribute("alt")).toBe("")
    expect(img.getAttribute("loading")).toBe("lazy")
    // Every source keeps its place in the words.
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "notes.docx",
      "Serratus.pdf, page 4",
      "Other.pdf, page 1",
    ])
    expect(screen.getByText("Source removed").closest("a")).toBeNull()
  })

  it("with none, the words are all there is in the row", () => {
    showPoint(sources.slice(0, 2))
    expect(pictureButton()).toBeNull()
    expect(document.querySelector("img")).toBeNull()
    expect(screen.getByText("Reach, then round.").closest("li")!.children).toHaveLength(1)
  })

  it("one that fails to load goes, and the point stays", () => {
    showPoint()
    fireEvent.error(pictureButton()!.querySelector("img")!)
    expect(pictureButton()).toBeNull()
    const row = screen.getByText("Reach, then round.").closest("li")!
    expect(row.children).toHaveLength(1)
    expect(within(row).getByRole("link", { name: "Serratus.pdf, page 4" })).toBeTruthy()
  })

  it("one that had already failed before the page was ready goes too", () => {
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true)
    showPoint()
    expect(pictureButton()).toBeNull()
    expect(screen.getByText("Reach, then round.")).toBeTruthy()
    complete.mockRestore()
  })

  it("opens large, with the point, its source and the way there, and closes", () => {
    showPoint()
    fireEvent.click(pictureButton()!)
    const dialog = screen.getByRole("dialog", { name: "Serratus.pdf, page 4" })
    expect(within(dialog).getByText("Reach, then round.")).toBeTruthy()
    expect(dialog.querySelector("img")!.getAttribute("src")).toBe(PICTURE)
    expect(within(dialog).getByRole("link", { name: "Open the source" }).getAttribute("href")).toBe("/files/f1?page=4")
    // The primitive caps no height, so this one must.
    expect(dialog.className).toMatch(/max-h-.*overflow-y-auto/)
    press("Close", within(dialog))
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})

describe("a picture when a new overview arrives", () => {
  const point = (text: string, n: number) => ({
    text,
    sources: [{ label: `a.pdf, page ${n}`, href: `/f?page=${n}`, pictureUrl: `/p${n}/picture` as string | null }],
  })
  const withPoints = (...lines: ReturnType<typeof point>[]) =>
    view({ finished: { ...finished, course: [{ key: "key_ideas", lines }], modules: [] } })
  const [first, second, fresh] = [point("First.", 1), point("Second.", 2), point("Fresh.", 3)]
  const pictures = () => screen.queryAllByRole("button", { name: /^Enlarge/ }).map((b) => b.getAttribute("aria-label"))

  it("stays with its own point: a failed one does not hide another, an open one does not become another", () => {
    const { rerender } = show(withPoints(first, second))
    const arrive = (...lines: ReturnType<typeof point>[]) =>
      rerender(
        <CourseOverview {...BASE} overview={withPoints(...lines)} changes={[]} report={null} reportChanges={[]} />,
      )
    fireEvent.error(screen.getByRole("button", { name: "Enlarge: a.pdf, page 1" }).querySelector("img")!)
    expect(pictures()).toEqual(["Enlarge: a.pdf, page 2"])

    // The same overview again (the 5 s refresh): still gone. Then a new point in its place: shown.
    arrive({ ...first }, { ...second })
    expect(pictures()).toEqual(["Enlarge: a.pdf, page 2"])
    arrive(fresh, second)
    expect(pictures()).toEqual(["Enlarge: a.pdf, page 3", "Enlarge: a.pdf, page 2"])

    press("Enlarge: a.pdf, page 2")
    arrive(second, fresh)
    expect(screen.getByRole("dialog", { name: "a.pdf, page 2" })).toBeTruthy()
    arrive(fresh, first)
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("is shown once for points one after another that share it, each with its own words and source", () => {
    const also = { text: "Also.", sources: [{ ...first.sources[0], label: "b.pdf, page 9", href: "/g?page=9" }] }
    const none = { text: "No picture.", sources: [{ label: "notes.docx", href: "/n", pictureUrl: null }] }
    show(withPoints(first, also, second, first, none, none))
    // Not joined across another point: the order stays.
    expect(pictures()).toEqual(["Enlarge: a.pdf, page 1", "Enlarge: a.pdf, page 2", "Enlarge: a.pdf, page 1"])
    const links = ["a.pdf, page 1", "b.pdf, page 9", "a.pdf, page 2", "a.pdf, page 1", "notes.docx", "notes.docx"]
    expect(screen.getAllByRole("link").map((l) => l.textContent)).toEqual(links)
    for (const text of ["First.", "Also."]) {
      expect(screen.getAllByText(text)[0].closest("li")!.querySelectorAll("a")).toHaveLength(1)
    }
    // Enlarged, it has the words of every point it is for.
    fireEvent.click(screen.getAllByRole("button", { name: "Enlarge: a.pdf, page 1" })[0])
    expect(screen.getByRole("dialog").textContent).toMatch(/First\..*Also\./)
  })

  it("the same point twice is shown twice", () => {
    const complain = vi.spyOn(console, "error").mockImplementation(() => {})
    show(withPoints(first, first))
    expect(screen.getAllByText("First.")).toHaveLength(2)
    expect(complain).not.toHaveBeenCalled()
    complain.mockRestore()
  })
})

describe("the switch", () => {
  // Radix opens a tab on mouse down.
  const open = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 })

  it("opens on Overview, and Listen says what it needs first", () => {
    show(view())
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Overview",
      "Report",
      "Listen",
      "Slides",
      "Files3",
    ])
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Overview")
    open("Listen")
    expect(screen.getByRole("tabpanel").textContent).toContain("Make the report first. The audio is made from it.")
    act(() => press("Open the report"))
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Report")
    open("Overview")
    expect(screen.getByRole("tabpanel").textContent).toContain("Course point.")
  })

  const withFiles = (over: Partial<ComponentProps<typeof CourseOverview>>) =>
    render(<CourseOverview {...BASE} overview={view()} changes={[]} report={null} reportChanges={[]} {...over} />)

  it("has a Files tab with the file count", () => {
    withFiles({ fileCount: 24 })
    expect(screen.getByRole("tab", { name: /Files\s*24/ })).toBeTruthy()
  })

  it("opens on Files when a file needs him", () => {
    withFiles({ filesNeedHim: true, files: <p>The file list</p> })
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Files3")
    expect(screen.getByRole("tabpanel").textContent).toBe("The file list")
  })

  it("opens on Files when the course has no files yet, since nothing else can be made", () => {
    withFiles({ fileCount: 0, overview: null, files: <p>Add files</p> })
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Files0")
  })

  it("opens on Overview otherwise", () => {
    withFiles({ filesNeedHim: false, files: <p>The file list</p> })
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Overview")
    expect(screen.getByRole("tabpanel").textContent).toContain("Course point.")
  })

  it("keeps the files mounted, out of sight, on another tab", () => {
    withFiles({ files: <div data-testid="files" /> })
    const files = screen.getByTestId("files")
    expect(files.closest("[hidden]")).not.toBeNull()
    open("Files3")
    expect(screen.getByTestId("files")).toBe(files)
    expect(files.closest("[hidden]")).toBeNull()
  })

  describe("coming back to the course", () => {
    it("opens on the tab he left, as Back from a file does", () => {
      const first = withFiles({})
      open("Files3")
      first.unmount()
      withFiles({})
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Files3")
    })

    it("only for that course", () => {
      const first = withFiles({})
      open("Files3")
      first.unmount()
      withFiles({ courseId: "c2" })
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Overview")
    })

    it("over the Files a file that needs him would open", () => {
      const first = withFiles({ filesNeedHim: true })
      open("Report")
      first.unmount()
      withFiles({ filesNeedHim: true })
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Report")
    })
  })

  describe("a #module- address", () => {
    // jsdom has no scrollIntoView: this one notes what was gone to.
    let went: Element[] = []
    beforeEach(() => {
      went = []
      Element.prototype.scrollIntoView = function (this: Element) {
        went.push(this)
      }
    })
    afterEach(() => {
      window.history.replaceState(null, "", window.location.pathname)
      delete (Element.prototype as Partial<Element>).scrollIntoView
    })

    it("opens Files and goes to the module, also when he last had another tab open", async () => {
      sessionStorage.setItem("study-course-tab:c1", "report")
      window.location.hash = "#module-m1"
      withFiles({ files: <div id="module-m1" /> })
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Files3")
      await waitFor(() => expect(went.map((e) => e.id)).toEqual(["module-m1"]))
    })

    it("as on the real page: GoToPlace beside it, effects run twice, Overview left open last time", async () => {
      sessionStorage.setItem("study-course-tab:c1", "overview")
      window.location.hash = "#module-m1"
      render(
        <StrictMode>
          <GoToPlace />
          <CourseOverview
            {...BASE}
            overview={view()}
            changes={[]}
            report={null}
            reportChanges={[]}
            files={<div id="module-m1" />}
          />
        </StrictMode>,
      )
      await act(async () => {})
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Files3")
      expect(document.getElementById("module-m1")!.closest("[hidden]")).toBeNull()
    })

    it("another # leaves the tab alone", async () => {
      window.location.hash = "#point-3"
      withFiles({ files: <div id="module-m1" /> })
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Overview")
      await act(async () => {})
      expect(went).toEqual([])
    })
  })

  it.each([
    ["none yet", null],
    ["ready", view()],
    ["failed", view({ state: "failed", reason: "It broke." })],
    ["writing", view({ state: "writing" })],
  ])("the overview's buttons and lines stay on its own tab: %s", (_name, overview) => {
    show(overview)
    open("Listen")
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Open the report"])
    expect(screen.queryByRole("status")).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("keeps refreshing while it is being written, whichever tab is open", async () => {
    vi.useFakeTimers()
    stubFetch(COST)
    show(view({ state: "writing", finished: null }))
    open("Slides")
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe("when the files have changed since it was made", () => {
  const openSlides = () => fireEvent.mouseDown(screen.getByRole("tab", { name: "Slides" }), { button: 0 })
  const NOTICE = "Your files have changed since this was made."
  const changes: OverviewChange[] = [
    { change: "changed", title: "Warm up" },
    { change: "new", title: "Knee" },
    { change: "changed", title: "Shoulder" },
    { change: "gone", title: "Hip" },
  ]
  const lines = ["Changed: Warm up, Shoulder", "Not in it yet: Knee", "No files ready in: Hip"]
  const noticeLines = () => within(screen.getByText(NOTICE).parentElement!).getAllByRole("listitem")

  it("says which modules, above the overview, with the one Make again button, which asks first", async () => {
    const calls = stubFetch(COST)
    show(view(), changes)
    expect(noticeLines().map((l) => l.textContent)).toEqual(lines)
    const text = document.body.textContent ?? ""
    expect(text.indexOf("Course point.")).toBeGreaterThan(text.indexOf(NOTICE))
    press("Make again")
    await within(screen.getByRole("dialog")).findByText("Do you want to go ahead?")
    expect(calls.map((c) => c.method)).toEqual(["GET"])
  })

  it("says only the kinds of change there are", () => {
    show(view(), [{ change: "new", title: "Knee" }])
    expect(noticeLines().map((l) => l.textContent)).toEqual(["Not in it yet: Knee"])
  })

  it("on the Slides tab, points to the Overview tab and has no button of its own", () => {
    show(view(), changes)
    openSlides()
    expect(noticeLines().map((l) => l.textContent)).toEqual(lines)
    expect(screen.getByText(/make the overview again on the Overview tab/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Make again" })).toBeNull()
    expect(screen.getByRole("group", { name: "Slides" })).toBeTruthy()
  })

  it("after a failed run, the button is Try again", () => {
    show(view({ state: "failed", reason: "It broke." }), changes)
    expect(screen.getByText(NOTICE)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Make again" })).toBeNull()
  })

  it.each([
    ["while one is being written", view({ state: "writing" }), changes],
    ["when nothing has changed", view(), []],
    ["when none was ever finished", view({ state: "failed", reason: "It broke.", finished: null }), changes],
  ])("is not there %s, on either tab", (_name, overview, changed) => {
    show(overview, changed)
    expect(screen.queryByText(NOTICE)).toBeNull()
    openSlides()
    expect(screen.getByRole("tabpanel").textContent).not.toBe("")
    expect(screen.queryByText(NOTICE)).toBeNull()
  })
})

describe("the Report tab", () => {
  const NOTICE = "Your files have changed since this was made."
  const report: NonNullable<ReportView["finished"]> = {
    madeOn: "18 Dec 2026",
    droppedLines: 1,
    unreadFiles: 0,
    modules: [
      {
        id: "m1",
        title: "Module 1",
        chapters: [
          {
            title: "Neck",
            sections: [
              { key: "teaching", lines: [line("First. Second.")] },
              { key: "tests_and_exercises", lines: [line("Chin tuck."), line("Old test.", "Source removed", null)] },
            ],
          },
        ],
      },
      { id: "none", title: "Other files", chapters: [] },
    ],
  }
  const reportView = (extra: Partial<ReportView> = {}): ReportView => ({
    state: "ready",
    reason: null,
    finished: report,
    ...extra,
  })
  const changed: OverviewChange[] = [{ change: "changed", title: "Neck module" }]
  const open = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 })
  function showReport(made: ReportView | null, reportChanges: OverviewChange[] = []) {
    render(<CourseOverview {...BASE} overview={view()} changes={[]} report={made} reportChanges={reportChanges} />)
    open("Report")
    return screen.getByRole("tabpanel")
  }

  it("with none yet: it asks about the report, and nothing starts before the yes", async () => {
    const calls = stubFetch(COST)
    expect(showReport(null).textContent).toContain("A longer write-up of every file")
    press("Make report")
    const dialog = within(screen.getByRole("dialog", { name: "Make report" }))
    await dialog.findByText("Do you want to go ahead?")
    press("Make report", dialog)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(calls).toEqual([
      { method: "GET", url: `${URL}?kind=report`, body: undefined },
      { method: "POST", url: URL, body: { kind: "report", confirm: true, mode: "new", shownUsd: 0.08 } },
    ])
  })

  it("while writing: says so, and the page refreshes", async () => {
    vi.useFakeTimers()
    stubFetch(COST)
    showReport(reportView({ state: "writing", finished: null }))
    expect(screen.getByRole("status").textContent).toMatch(/^Writing the report\./)
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("failed: the reason, Try again, and the old report still there", () => {
    const panel = showReport(reportView({ state: "failed", reason: "The AI balance is empty." }))
    expect(screen.getByRole("alert").textContent).toBe("The AI balance is empty.")
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
    expect(panel.textContent).toContain("First. Second.")
  })

  it("ready: a contents list that jumps to each module, then modules, chapters and text with sources", () => {
    const panel = showReport(reportView())
    const contents = within(screen.getByRole("navigation", { name: "In this report" })).getAllByRole("link")
    expect(contents.map((a) => a.textContent)).toEqual(["Module 1", "Other files"])
    for (const a of contents) {
      const target = document.getElementById(a.getAttribute("href")!.slice(1))
      expect(target!.textContent).toBe(a.textContent)
      // Else Next does not know the address, and the way back to it shows the page he came from.
      expect(a.hasAttribute("data-by-next")).toBe(true)
    }
    expect(screen.getAllByRole("heading").map((h) => `${h.tagName} ${h.textContent}`)).toEqual([
      "H2 Study this course",
      "H3 Module 1",
      "H4 Neck",
      "H5 What it teaches",
      "H5 Tests and exercises",
      "H3 Other files",
    ])
    expect(screen.getByText("First. Second.").closest("li")).toBeNull()
    expect(screen.getByText("Chin tuck.").closest("li")).toBeTruthy()
    expect(within(panel).getAllByRole("link", { name: "a.pdf, page 4" })).toHaveLength(2)
    expect(screen.getByText("Source removed").closest("a")).toBeNull()
    expect(panel.querySelector("img")).toBeNull()
    expect(panel.textContent).toContain("1 line was left out because your files did not back it up.")
    expect(screen.getByRole("link", { name: "Save as PDF" }).getAttribute("href")).toBe(
      "/admin/study/courses/c1/report/print",
    )
  })

  it("with one part only: no contents list, and the way to the PDF is still there", () => {
    showReport(reportView({ finished: { ...report, modules: report.modules.slice(0, 1) } }))
    expect(screen.queryByRole("navigation", { name: "In this report" })).toBeNull()
    expect(screen.getByRole("heading", { name: "Module 1" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Save as PDF" })).toBeTruthy()
  })

  // A course is often one file with the course's own name. "Proximal-to-Distal.pdf" becomes "Proximal to Distal".
  it("does not head the only chapter with the name right above it", () => {
    const [{ chapters }] = report.modules
    const headings = (...titles: string[]) => {
      const modules = [
        { id: "none", title: "Proximal-to-Distal", chapters: titles.map((title) => ({ ...chapters[0], title })) },
      ]
      showReport(reportView({ finished: { ...report, modules } }))
      const found = screen.getAllByRole("heading").map((h) => h.textContent)
      cleanup()
      return found.filter((h) => /distal|neck/i.test(h!))
    }
    expect(headings("Proximal to distal")).toEqual(["Proximal-to-Distal"])
    expect(headings("Neck")).toEqual(["Proximal-to-Distal", "Neck"])
    // Beside another chapter, its name says where it begins.
    expect(headings("Proximal to distal", "Neck")).toEqual(["Proximal-to-Distal", "Proximal to distal", "Neck"])
  })

  it("says when the files have changed since the report was made, and not on the overview", () => {
    expect(showReport(reportView(), changed).textContent).toContain(`${NOTICE}Changed: Neck module`)
    expect(screen.getAllByRole("button", { name: "Make again" })).toHaveLength(1)
    open("Overview")
    expect(screen.queryByText(NOTICE)).toBeNull()
  })
})

describe("the Listen tab", () => {
  const open = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 })
  const report = { state: "ready", reason: null, finished: { modules: [] } } as unknown as ReportView
  const audio = (extra: Partial<AudioView> = {}, reportChanged = false): AudioView => ({
    state: "ready",
    reason: null,
    finished: {
      madeOn: "18 Dec 2026",
      droppedLines: 0,
      unreadFiles: 0,
      url: "/audio?made=1",
      seconds: 60,
      chapters: [{ title: "Neck", start: 0, lines: [{ text: "Neck.", heading: true, sources: [] }] }],
      reportChanged,
    },
    ...extra,
  })
  const page = (made: AudioView | null) => (
    <CourseOverview {...BASE} audio={made} overview={view()} changes={[]} report={report} reportChanges={[]} />
  )
  const NOTICE = "Your report has changed since this was made."

  it("with a report and no audio yet: it asks about the audio first", async () => {
    const calls = stubFetch({ ...COST, unreadFiles: 0 })
    render(page(null))
    open("Listen")
    press("Make audio")
    const dialog = within(screen.getByRole("dialog", { name: "Make audio" }))
    await dialog.findByText("Do you want to go ahead?")
    press("Make audio", dialog)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(calls).toEqual([
      { method: "GET", url: `${URL}?kind=audio`, body: undefined },
      { method: "POST", url: URL, body: { kind: "audio", confirm: true, mode: "new", shownUsd: 0.08 } },
    ])
  })

  it("while it is made: says so, the page refreshes, and the old one still plays", async () => {
    vi.useFakeTimers()
    stubFetch(COST)
    render(page(audio({ state: "writing" }, true)))
    open("Listen")
    expect(screen.getByRole("status").textContent).toMatch(/^Making the audio\./)
    expect(document.querySelector("audio")).toBeTruthy()
    expect(screen.queryByText(NOTICE)).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("failed: the reason, Try again, and the old one still plays", () => {
    render(page(audio({ state: "failed", reason: "It broke." })))
    open("Listen")
    expect(screen.getByRole("alert").textContent).toBe("It broke.")
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
    expect(document.querySelector("audio")).toBeTruthy()
  })

  it("says when the report was made again since, and only then", () => {
    const { rerender } = render(page(audio()))
    open("Listen")
    expect(screen.queryByText(NOTICE)).toBeNull()
    rerender(page(audio({}, true)))
    expect(screen.getByText(NOTICE)).toBeTruthy()
    expect(screen.getAllByRole("button", { name: "Make again" })).toHaveLength(1)
  })

  it("a line can be flagged on each of the three, as a line of that one, and a heading cannot", async () => {
    const calls = stubFetch(COST, new Response(null, { status: 204 }))
    const said = audio()
    said.finished!.chapters[0].lines.push(
      { text: "Tuck.", heading: true, sources: [] },
      { ...line("Said."), heading: false },
    )
    const written = {
      ...report,
      finished: {
        modules: [
          { id: "m1", title: "M", chapters: [{ title: "C", sections: [{ key: "teaching", lines: [line("Read.")] }] }] },
        ],
      },
    } as unknown as ReportView
    const flags = Object.fromEntries(
      ["overview", "report", "audio"].map((k) => [k, { outputId: `${k}-id`, lines: {} }]),
    ) as Parameters<typeof CourseOverview>[0]["flags"]
    render(
      <CourseOverview
        {...BASE}
        flags={flags}
        audio={said}
        overview={view()}
        changes={[]}
        report={written}
        reportChanges={[]}
      />,
    )
    const names = () =>
      within(screen.getByRole("tabpanel"))
        .queryAllByRole("button", { name: /^This reads wrong/ })
        .map((b) => b.getAttribute("aria-label"))
    for (const [tab, lines] of [
      ["Overview", ["Course point.", "Module point.", "Old point.", "A rule."]],
      ["Report", ["Read."]],
      ["Listen", ["Said."]],
      ["Slides", []],
    ] as const) {
      open(tab)
      expect(names()).toEqual(lines.map((l) => `This reads wrong: ${l}`))
      if (!lines.length) continue
      press(`This reads wrong: ${lines[0]}`)
      press("Flag this line")
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    }
    expect(calls.map((c) => [c.method, c.url])).toEqual(
      ["overview", "report", "audio"].map((k) => ["PUT", `/api/admin/study/outputs/${k}-id/flags`]),
    )
  })

  it("the same player stays, out of sight, while another tab is open", () => {
    render(page(audio()))
    open("Listen")
    const player = document.querySelector("audio")!
    open("Report")
    expect(document.querySelector("audio")).toBe(player)
    expect(player.closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(true)
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1)
  })
})
