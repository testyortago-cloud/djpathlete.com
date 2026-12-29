// @vitest-environment jsdom
import { STUDY_BODY_AREAS } from "@/lib/study/body-areas"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"

const toastError = vi.fn()
const toastSuccess = vi.fn()
vi.mock("sonner", () => ({
  toast: { success: (...a: unknown[]) => toastSuccess(...a), error: (...a: unknown[]) => toastError(...a) },
}))
const push = vi.fn()
const refresh = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }))

// Dragging cannot be done in jsdom, so each DndContext hands its onDragEnd to the test, keyed by its id.
const dragEnd = new Map<string, (e: unknown) => void>()
vi.mock("@dnd-kit/core", async (importOriginal) => {
  const real = await importOriginal<typeof import("@dnd-kit/core")>()
  return {
    ...real,
    DndContext: (props: { id?: string; onDragEnd?: (e: unknown) => void; children: ReactNode }) => {
      if (props.id && props.onDragEnd) dragEnd.set(props.id, props.onDragEnd)
      return <>{props.children}</>
    },
  }
})

import { CourseStructure } from "@/components/admin/study/CourseStructure"
import { CourseHeader } from "@/components/admin/study/CourseHeader"
import type { StudyFile } from "@/lib/db/study-files"
import type { StudyFileView } from "@/lib/study/file-view"
import type { StudyCourse } from "@/lib/db/study-courses"
import type { StudyBodyArea } from "@/lib/study/body-areas"
import { THERE, cutConnection } from "./connection"

const C = "00000000-0000-0000-0000-0000000000c1"
const M1 = "00000000-0000-0000-0000-0000000000a1"
const M2 = "00000000-0000-0000-0000-0000000000a2"
const L1 = "00000000-0000-0000-0000-0000000000b1"
const L2 = "00000000-0000-0000-0000-0000000000b2"

const modules = [
  { id: M1, title: "Week 1" },
  { id: M2, title: "Week 2" },
]
const lessons = [
  { id: L1, module_id: M1, title: "Intro" },
  { id: L2, module_id: M1, title: "Squats" },
]
function f(
  id: string,
  name: string,
  module_id: string | null,
  lesson_id: string | null,
  extra: Partial<StudyFile & StudyFileView> = {},
) {
  return {
    id,
    business_id: "b",
    course_id: C,
    module_id,
    lesson_id,
    kind: "pdf",
    original_name: name,
    mime: "application/pdf",
    size_bytes: 2048,
    storage_path: "p",
    source_url: null,
    page_count: null,
    duration_seconds: null,
    status: "ready",
    status_reason: null,
    processed_at: null,
    created_at: "2026-12-15T00:00:00Z",
    upload_stopped: false,
    ...extra,
  } as StudyFile & StudyFileView
}
const files = [
  f("f1", "intro.pdf", M1, L1),
  f("f2", "squat-cues.pdf", M1, L2, { status: "failed", status_reason: "The file is damaged." }),
  f("f3", "loose.pdf", null, null, { status: "uploaded" }),
]

function stubFetch(handler: (method: string, url: string, body: unknown) => Response | undefined) {
  const calls: { method: string; url: string; body: unknown }[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      if (method === "OPTIONS") return THERE()
      calls.push({ method, url, body })
      return handler(method, url, body) ?? new Response(JSON.stringify({}), { status: 200 })
    }),
  )
  return calls
}

const textOrder = (...needles: string[]) => {
  const text = document.body.textContent ?? ""
  return needles.map((n) => text.indexOf(n))
}

async function openMenu(name: RegExp) {
  const trigger = screen.getByRole("button", { name })
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  fireEvent.pointerUp(trigger, { button: 0 })
  fireEvent.click(trigger)
  return screen.findByRole("menu")
}

beforeEach(() => {
  vi.clearAllMocks()
  dragEnd.clear()
})

describe("CourseStructure", () => {
  it("with no files says where to add them, and not that every file is in a module", () => {
    const { unmount } = render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={[]} />)
    expect(screen.getByText("No files yet. Add them below.")).toBeTruthy()
    expect(screen.queryByText("Every file is in a module.")).toBeNull()
    unmount()
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={[files[0]]} />)
    expect(screen.getByText("Every file is in a module.")).toBeTruthy()
  })

  // C5: modules mean nothing on a course that is one file.
  it.each([
    ["no file", [], ["Files"], false],
    ["one file", [files[2]], ["Files"], false],
    ["two files", [files[2], f("f4", "more.pdf", null, null)], ["Files"], true],
  ])(
    "with no modules and %s, calls the list Files, and offers a module from the second file on",
    (_n, own, h3, add) => {
      render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={own} />)
      expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(h3)
      expect(!!screen.queryByRole("button", { name: "Add module" })).toBe(add)
      // Its only choice would be "Not in a module", where the file already is.
      expect(screen.queryByRole("button", { name: /^Move / })).toBeNull()
    },
  )

  it("links to where the files are sorted into modules, from the second file on that is in no lesson", () => {
    const link = () => screen.queryByRole("link", { name: "Sort files into modules" })?.getAttribute("href")
    const own = [files[2], f("f4", "more.pdf", M1, null)]
    const { unmount } = render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={own} />)
    expect(link()).toBe(`/admin/study/courses/${C}/organize`)
    unmount()
    // Two of these three are in a lesson, and stay there.
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    expect(link()).toBeUndefined()
  })

  it("with a module, one file is enough for all of it", () => {
    render(<CourseStructure courseId={C} modules={[modules[0]]} lessons={[]} files={[files[2]]} />)
    expect(screen.getByRole("heading", { name: "Not in a module" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Add module" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Move loose.pdf" })).toBeTruthy()
  })

  it("shows modules, then their lessons and files, in order, then 'Not in a module'", () => {
    stubFetch(() => undefined)
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    const order = textOrder(
      "Week 1",
      "Intro",
      "intro.pdf",
      "Squats",
      "squat-cues.pdf",
      "Week 2",
      "Not in a module",
      "loose.pdf",
    )
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(screen.getByText("Failed")).toBeTruthy()
    expect(screen.getByText(/The file is damaged\./)).toBeTruthy()
    expect(screen.getByText("Waiting to be read")).toBeTruthy()
  })

  it("a module has the id that its link on a body area's page goes to, clear of the bar at the top", () => {
    stubFetch(() => undefined)
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    const block = document.getElementById(`module-${M2}`)!
    expect(within(block).getByText("Week 2")).toBeTruthy()
    expect(within(block).queryByText("Week 1")).toBeNull()
    expect(block.className).toContain("scroll-mt-20")
  })

  it("a ready file's name links to its viewer; a file not read yet is plain text", () => {
    stubFetch(() => undefined)
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    expect(screen.getByRole("link", { name: "intro.pdf" }).getAttribute("href")).toBe(
      `/admin/study/courses/${C}/files/f1`,
    )
    expect(screen.queryByRole("link", { name: "squat-cues.pdf" })).toBeNull()
    expect(screen.queryByRole("link", { name: "loose.pdf" })).toBeNull()
  })

  // L4: on a computer a long Loom name was cut off, and hovering it showed nothing more. jsdom lays nothing out, so
  // this checks the classes: wrapped, never cut to one line, for a ready file's link and a plain name alike.
  it("a file's whole name shows: it wraps, it is never cut off", () => {
    stubFetch(() => undefined)
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    for (const name of [screen.getByRole("link", { name: "intro.pdf" }), screen.getByText("loose.pdf")]) {
      const classes = name.className.split(" ")
      expect(classes).toContain("wrap-anywhere")
      expect(classes).not.toContain("truncate")
    }
  })

  it("Move to… sends the chosen module and lesson", async () => {
    const calls = stubFetch(() => undefined)
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    const menu = await openMenu(/move loose\.pdf/i)
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Squats in Week 1/ }))
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true))
    const patch = calls.find((c) => c.method === "PATCH")!
    expect(patch.url).toBe("/api/admin/study/files/f3")
    expect(patch.body).toEqual({ module_id: M1, lesson_id: L2 })
    await waitFor(() => expect(refresh).toHaveBeenCalled()) // the page works out again whether the overview is out of date
  })

  it("Move to… 'Not in a module' clears both", async () => {
    const calls = stubFetch(() => undefined)
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    const menu = await openMenu(/move intro\.pdf/i)
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Not in a module" }))
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true))
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ module_id: null, lesson_id: null })
  })

  it("a failed module reorder puts the old order back and shows the error", async () => {
    const calls = stubFetch((method) =>
      method === "PUT"
        ? new Response(JSON.stringify({ error: "Could not save the order." }), { status: 400 })
        : undefined,
    )
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    await act(async () => {
      dragEnd.get("study-modules")!({ active: { id: M1 }, over: { id: M2 } })
    })
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not save the order."))
    const put = calls.find((c) => c.method === "PUT")!
    expect(put.url).toBe(`/api/admin/study/courses/${C}/modules`)
    expect(put.body).toEqual({ ids: [M2, M1] })
    const [w1, w2] = textOrder("Week 1", "Week 2")
    expect(w1).toBeLessThan(w2)
  })

  // The router keeps a page for half a minute. Without the refresh, "Sort files into modules" would open as it was before.
  it.each([
    [
      "adding a module",
      () => {
        fireEvent.click(screen.getByRole("button", { name: "Add module" }))
        fireEvent.change(screen.getByRole("textbox"), { target: { value: "Week 3" } })
        fireEvent.submit(screen.getByRole("textbox"))
      },
    ],
    [
      "renaming one",
      () => {
        fireEvent.click(screen.getByRole("button", { name: /Week 2.*name|name.*Week 2|^Week 2$/i }))
        fireEvent.change(screen.getByRole("textbox"), { target: { value: "Week 9" } })
        fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })
      },
    ],
    [
      "putting them in another order",
      () => act(async () => dragEnd.get("study-modules")!({ active: { id: M1 }, over: { id: M2 } })),
    ],
  ])("%s refreshes the pages that show the modules", async (_name, change) => {
    stubFetch(() => Response.json({ module: { ...modules[0], id: "m9", title: "Week 3" } }))
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    await change()
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
  })

  it("a lesson reorder sends the new order for that module", async () => {
    const calls = stubFetch((method) => (method === "PUT" ? new Response(null, { status: 204 }) : undefined))
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    await act(async () => {
      dragEnd.get(`study-lessons-${M1}`)!({ active: { id: L2 }, over: { id: L1 } })
    })
    const put = calls.find((c) => c.method === "PUT")!
    expect(put.url).toBe(`/api/admin/study/modules/${M1}/lessons`)
    expect(put.body).toEqual({ ids: [L2, L1] })
    const [squats, intro] = textOrder("Squats", "Intro")
    expect(squats).toBeLessThan(intro)
    expect(refresh).toHaveBeenCalled()
  })

  it("a finger on a handle drags the row: without this the phone scrolls the page instead", () => {
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    const handles = screen.getAllByRole("button", { name: /^Drag / })
    expect(handles).toHaveLength(modules.length + lessons.length)
    for (const handle of handles) expect(handle.className).toContain("touch-none")
  })

  it("deleting a module says its files move to 'Not in a module', and does it", async () => {
    const calls = stubFetch(() => new Response(null, { status: 204 }))
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    fireEvent.click(screen.getByRole("button", { name: "Delete Week 1" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog.textContent).toMatch(/Files in it move to .Not in a module./)
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }))
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.url === `/api/admin/study/modules/${M1}`)).toBe(true),
    )
    await waitFor(() => expect(screen.queryByText("Intro")).toBeNull())
    const [notIn, intro] = textOrder("Not in a module", "intro.pdf")
    expect(notIn).toBeLessThan(intro)
    expect(refresh).toHaveBeenCalled()
  })

  // With no module left the list under it is called "Files".
  it("deleting the only module does not name a list that will not be there", async () => {
    render(<CourseStructure courseId={C} modules={[modules[0]]} lessons={[]} files={files.slice(0, 1)} />)
    fireEvent.click(screen.getByRole("button", { name: "Delete Week 1" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog.textContent).toContain("This deletes the module and its lessons. Its files stay in the course.")
    expect(dialog.textContent).not.toContain("Not in a module")
  })

  it("deleting a lesson keeps its files in the module, and refreshes the page", async () => {
    const calls = stubFetch(() => new Response(null, { status: 204 }))
    render(<CourseStructure courseId={C} modules={modules} lessons={lessons} files={files} />)
    fireEvent.click(screen.getByRole("button", { name: "Delete Intro" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.url)).toEqual([`/api/admin/study/lessons/${L1}`])
    expect(screen.queryByText("Intro")).toBeNull()
    const [file, notIn] = textOrder("intro.pdf", "Not in a module")
    expect(file).toBeLessThan(notIn)
  })
})

describe("CourseHeader", () => {
  const course: StudyCourse = {
    id: C,
    business_id: "b",
    title: "AI Injuries",
    source: "Darren's mentor",
    notes: null,
    body_areas: ["knee"],
    folder_id: null,
    terms_ok_at: null,
    created_by: null,
    created_at: "2026-12-15T00:00:00Z",
    updated_at: "2026-12-15T00:00:00Z",
  }

  // C4: the pencil came only under a mouse, so on a phone nothing said that these can be filled in.
  it("shows a pencil on everything that can be changed, filled in or not, without a mouse on it", () => {
    render(
      <CourseHeader
        areas={[...STUDY_BODY_AREAS]}
        course={{ ...course, source: null, notes: "Two parts" }}
        fileCount={0}
        readableCount={0}
      />,
    )
    const changeable = screen.getAllByRole("button", { name: /Click to change/ })
    expect(changeable.map((b) => b.textContent)).toEqual([course.title, "Add where this course came from", "Two parts"])
    for (const button of changeable) {
      const pencil = button.querySelector("svg.lucide-pencil")!
      expect(pencil.getAttribute("class")).toContain("text-muted-foreground")
      expect(pencil.getAttribute("class")).not.toMatch(/opacity|hidden|invisible/)
    }
  })

  it("the delete-course confirm says how many files go with it", async () => {
    const calls = stubFetch(() => new Response(null, { status: 204 }))
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={3} readableCount={0} />)
    fireEvent.click(screen.getByRole("button", { name: "Delete course" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog.textContent).toContain("This deletes the course and all 3 files in it. This can't be undone.")
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(push).toHaveBeenCalledWith("/admin/study"))
    // Fetched again, not from the router's cache, which would still list the deleted course.
    expect(refresh).toHaveBeenCalled()
    expect(calls.find((c) => c.method === "DELETE")!.url).toBe(`/api/admin/study/courses/${C}`)
  })

  it("a body-area chip saves straight away", async () => {
    const calls = stubFetch(() => new Response(JSON.stringify({ course }), { status: 200 }))
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={0} readableCount={0} />)
    const hip = screen.getByRole("button", { name: "Hip and groin" })
    expect(hip.getAttribute("aria-pressed")).toBe("false")
    fireEvent.click(hip)
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Saved"))
    expect(calls[0]).toMatchObject({
      method: "PATCH",
      url: `/api/admin/study/courses/${C}`,
      body: { body_areas: ["knee", "hip"] },
    })
    expect(hip.getAttribute("aria-pressed")).toBe("true")
  })

  const header = (over: Partial<StudyCourse>, foundIn: StudyBodyArea[] = []) =>
    render(
      <CourseHeader
        areas={[...STUDY_BODY_AREAS]}
        course={{ ...course, ...over }}
        fileCount={3}
        readableCount={0}
        foundIn={foundIn}
      />,
    )

  it("a found area is pressed with a tick", () => {
    header({ body_areas: [] }, ["shoulder"])
    const shoulder = screen.getByRole("button", { name: "Shoulder" })
    expect(shoulder.getAttribute("aria-pressed")).toBe("true")
    expect(shoulder.querySelector("svg")).not.toBeNull()
    const knee = screen.getByRole("button", { name: "Knee" })
    expect(knee.getAttribute("aria-pressed")).toBe("false")
    expect(knee.querySelector("svg")).toBeNull()
  })

  it("an area he added is pressed", () => {
    header({ body_areas: ["knee"] })
    const knee = screen.getByRole("button", { name: "Knee" })
    expect(knee.getAttribute("aria-pressed")).toBe("true")
    expect(knee.querySelector("svg")).not.toBeNull()
    expect(knee.getAttribute("aria-disabled")).toBeNull()
  })

  it("pressing a found area sends nothing, and it stays pressed", async () => {
    const calls = stubFetch(() => new Response(JSON.stringify({ course }), { status: 200 }))
    header({ body_areas: [] }, ["shoulder"])
    const shoulder = screen.getByRole("button", { name: "Shoulder" })
    expect(shoulder.getAttribute("title")).toBe("Found in its files")
    expect(shoulder.getAttribute("aria-disabled")).toBe("true")
    fireEvent.click(shoulder)
    // The same fake records a press that does send, so an empty list is not a fake that hears nothing.
    fireEvent.click(screen.getByRole("button", { name: "Knee" }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Saved"))
    expect(calls.filter((c) => c.method === "PATCH")).toEqual([
      { method: "PATCH", url: `/api/admin/study/courses/${C}`, body: { body_areas: ["knee"] } },
    ])
    expect(shoulder.getAttribute("aria-pressed")).toBe("true")
  })

  it("pressing another area adds it, and a found one is not saved with it", async () => {
    const calls = stubFetch(() => new Response(JSON.stringify({ course }), { status: 200 }))
    header({ body_areas: [] }, ["shoulder"])
    const knee = screen.getByRole("button", { name: "Knee" })
    fireEvent.click(knee)
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Saved"))
    expect(calls[0]).toMatchObject({ method: "PATCH", body: { body_areas: ["knee"] } })
    expect(knee.getAttribute("aria-pressed")).toBe("true")
  })

  it("an area he adds here is on this course straight away", async () => {
    const CALF = { code: "own-0a1b2c3d", label: "Calf and shin" }
    const calls = stubFetch((method, url) =>
      url.endsWith("/areas")
        ? new Response(
            JSON.stringify(
              method === "GET" ? { estimate: { usd: 0.01, label: "about $0.01" } } : { area: CALF, courses: 0 },
            ),
          )
        : new Response(JSON.stringify({ course })),
    )
    header({ body_areas: ["knee"] })
    fireEvent.click(screen.getByRole("button", { name: "Add an area" }))
    const box = await screen.findByRole("dialog")
    fireEvent.change(within(box).getByLabelText("Name of the area"), { target: { value: "Calf and shin" } })
    await within(box).findByText("Study will look for it in all your files.")
    fireEvent.click(within(box).getByRole("button", { name: "Add area" }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Saved"))
    expect(calls.filter((c) => c.method === "PATCH")).toEqual([
      { method: "PATCH", url: `/api/admin/study/courses/${C}`, body: { body_areas: ["knee", CALF.code] } },
    ])
  })

  it("says Study found areas in its files only when it found some", () => {
    const say = (foundIn: StudyBodyArea[]) => {
      const { container, unmount } = header({ body_areas: [] }, foundIn)
      const text = container.textContent!
      unmount()
      return text
    }
    const line = "Study found these in its files. Press another area to add it."
    expect(say(["shoulder", "neck"])).toContain(line)
    expect(say([])).not.toContain(line)
    expect(say([])).not.toContain("Found in its files")
  })

  // C7: it read "all 1 file".
  it("with one file the delete-course sentence says its file", async () => {
    stubFetch(() => undefined)
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={1} readableCount={0} />)
    fireEvent.click(screen.getByRole("button", { name: "Delete course" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog.textContent).toContain("This deletes the course and its file. This can't be undone.")
    expect(dialog.textContent).not.toContain("all 1 file")
  })

  it("with no files the delete-course sentence does not count them", async () => {
    stubFetch(() => undefined)
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={0} readableCount={0} />)
    fireEvent.click(screen.getByRole("button", { name: "Delete course" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog.textContent).toContain("This deletes the course. This can't be undone.")
    expect(dialog.textContent).not.toContain("0 files")
  })

  it("every chip is disabled while a body-area save is in flight", async () => {
    let finish: (r: Response) => void = () => {}
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((r) => (finish = r))),
    )
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={0} readableCount={0} />)
    fireEvent.click(screen.getByRole("button", { name: "Hip and groin" }))
    const chip = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement
    expect(chip("Shoulder").disabled).toBe(true)
    expect(chip("Hip and groin").disabled).toBe(true)
    await act(async () => finish(new Response(JSON.stringify({ course }), { status: 200 })))
    await waitFor(() => expect(chip("Shoulder").disabled).toBe(false))
  })

  it("what he typed stays in the box when it could not be saved, and can be saved from there", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")))
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={0} readableCount={0} />)
    fireEvent.click(screen.getByRole("button", { name: /^Notes/ }))
    const box = () => screen.getByLabelText<HTMLTextAreaElement>("Notes")
    fireEvent.change(box(), { target: { value: "Watch week 3 again" } })
    expect(box().getAttribute("aria-invalid")).not.toBe("true")
    fireEvent.blur(box())
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/^No answer came back/)))
    expect(box().value).toBe("Watch week 3 again")
    // The red edge, until it is saved.
    expect(box().getAttribute("aria-invalid")).toBe("true")
    // He has gone on to something else by now, which may be another box.
    expect(document.activeElement).toBe(document.body)

    const calls = stubFetch(() => undefined)
    fireEvent.blur(box())
    await screen.findByRole("button", { name: /^Notes: Watch week 3 again/ })
    expect(calls).toEqual([expect.objectContaining({ method: "PATCH", body: { notes: "Watch week 3 again" } })])
    fireEvent.click(screen.getByRole("button", { name: /^Notes/ }))
    expect(box().getAttribute("aria-invalid")).not.toBe("true")
  })

  it("Escape in a box that could not be saved puts the old words back", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")))
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={0} readableCount={0} />)
    fireEvent.click(screen.getByRole("button", { name: /^Course name/ }))
    const box = () => screen.getByLabelText("Course name")
    fireEvent.change(box(), { target: { value: "Shoulders" } })
    fireEvent.blur(box())
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    fireEvent.keyDown(box(), { key: "Escape" })
    fireEvent.click(screen.getByRole("button", { name: /^Course name: AI Injuries/ }))
    expect(box()).toHaveProperty("value", "AI Injuries")
    expect(document.activeElement).toBe(box())
  })

  it("Escape cancels an edit, even when the box's blur fires as it is removed", async () => {
    const calls = stubFetch(() => undefined)
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={0} readableCount={0} />)
    fireEvent.click(screen.getByRole("button", { name: /Course name: AI Injuries/ }))
    const input = screen.getByLabelText("Course name")
    fireEvent.change(input, { target: { value: "Typed by mistake" } })
    // A browser blurs a focused box when it is taken away; fire both before React re-renders.
    act(() => {
      fireEvent.keyDown(input, { key: "Escape" })
      fireEvent.blur(input)
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(calls).toHaveLength(0)
    expect(screen.getByText("AI Injuries")).toBeTruthy()
    expect(screen.queryByText("Typed by mistake")).toBeNull()
  })
})

describe("Reading files", () => {
  const course: StudyCourse = {
    id: C,
    business_id: "b",
    title: "AI Injuries",
    source: null,
    notes: null,
    body_areas: [],
    folder_id: null,
    terms_ok_at: null,
    created_by: null,
    created_at: "2026-12-15T00:00:00Z",
    updated_at: "2026-12-15T00:00:00Z",
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it("'Read files' shows only when a file can be read, posts the course, says how many and refreshes", async () => {
    const calls = stubFetch(() => new Response(JSON.stringify({ queued: 3, failed: 0 }), { status: 200 }))
    const { rerender } = render(
      <CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={4} readableCount={0} />,
    )
    expect(screen.queryByRole("button", { name: /Read files/ })).toBeNull()
    rerender(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={4} readableCount={3} />)
    fireEvent.click(screen.getByRole("button", { name: /Read files/ }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Reading 3 files…"))
    expect(calls).toEqual([{ method: "POST", url: `/api/admin/study/courses/${C}/process`, body: undefined }])
    expect(refresh).toHaveBeenCalled()
  })

  it("'Read files' says 'Nothing to read' when nothing went", async () => {
    stubFetch(() => new Response(JSON.stringify({ queued: 0, failed: 0 }), { status: 200 }))
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={1} readableCount={1} />)
    fireEvent.click(screen.getByRole("button", { name: /Read files/ }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Nothing to read"))
  })

  it("'Read files' says how many could not start", async () => {
    stubFetch(() => new Response(JSON.stringify({ queued: 2, failed: 1 }), { status: 200 }))
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={3} readableCount={3} />)
    fireEvent.click(screen.getByRole("button", { name: /Read files/ }))
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Reading 2 files… 1 file couldn't start. Press Try again on it."),
    )
  })

  it("'Read files' shows the route's error", async () => {
    stubFetch(
      () =>
        new Response(JSON.stringify({ error: "We couldn't start reading this file. Press Try again." }), {
          status: 502,
        }),
    )
    render(<CourseHeader areas={[...STUDY_BODY_AREAS]} course={course} fileCount={1} readableCount={1} />)
    fireEvent.click(screen.getByRole("button", { name: /Read files/ }))
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("We couldn't start reading this file. Press Try again."),
    )
  })

  it("'Try again' on failed and unreadable rows only; it posts the file and shows Reading…", async () => {
    const calls = stubFetch(() => new Response(JSON.stringify({ status: "processing" }), { status: 200 }))
    render(
      <CourseStructure
        courseId={C}
        modules={[]}
        lessons={[]}
        files={[
          f("a", "bad.pdf", null, null, { status: "failed", status_reason: "This file is damaged." }),
          f("b", "blank.pdf", null, null, { status: "unreadable" }),
          f("c", "fine.pdf", null, null, { status: "ready" }),
          f("e", "new.pdf", null, null, { status: "uploaded" }),
        ]}
      />,
    )
    const buttons = screen.getAllByRole("button", { name: /Try again/ })
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Try again: bad.pdf", "Try again: blank.pdf"])
    fireEvent.click(buttons[0])
    await waitFor(() =>
      expect(calls).toEqual([{ method: "POST", url: "/api/admin/study/files/a/process", body: undefined }]),
    )
    await waitFor(() => expect(screen.getByText("Reading…")).toBeTruthy())
    expect(screen.queryByText("This file is damaged.")).toBeNull()
  })

  it("an upload that stopped says so and what to do, with no Try again; one still going says Uploading", () => {
    stubFetch(() => undefined)
    render(
      <CourseStructure
        courseId={C}
        modules={[]}
        lessons={[]}
        files={[
          { ...f("a", "dead.mp4", null, null, { status: "uploading" }), upload_stopped: true },
          { ...f("b", "live.mp4", null, null, { status: "uploading" }), upload_stopped: false },
        ]}
      />,
    )
    const [dead, live] = screen.getAllByRole("listitem")
    expect(dead.textContent).toContain("Upload stopped")
    expect(dead.textContent).toContain("Delete it and add the file again.")
    expect(dead.textContent).not.toContain("Uploading")
    expect(live.textContent).toContain("Uploading")
    expect(live.textContent).not.toContain("Upload stopped")
    expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull()
  })

  describe("a Loom row", () => {
    const URL1 = "https://www.loom.com/share/abc123"
    const loomFile = (id: string, extra: Partial<StudyFile> = {}) =>
      f(id, `Talk ${id}`, null, null, {
        kind: "loom",
        storage_path: null,
        size_bytes: null,
        source_url: URL1,
        ...extra,
      })

    it("with no transcript it reads Needs a transcript, not Waiting to be read", () => {
      stubFetch(() => undefined)
      render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={[loomFile("a", { status: "uploaded" })]} />)
      expect(screen.getByText("Needs a transcript")).toBeTruthy()
      expect(screen.queryByText("Waiting to be read")).toBeNull()
    })

    it("a PDF not read yet still reads Waiting to be read, beside such a Loom", () => {
      stubFetch(() => undefined)
      render(
        <CourseStructure
          courseId={C}
          modules={[]}
          lessons={[]}
          files={[loomFile("a", { status: "uploaded" }), f("p", "deck.pdf", null, null, { status: "uploaded" })]}
        />,
      )
      expect(screen.getByText("Waiting to be read")).toBeTruthy()
      expect(screen.getAllByText("Needs a transcript")).toHaveLength(1)
    })

    it("a ready or failed Loom keeps Ready and Failed", () => {
      stubFetch(() => undefined)
      render(
        <CourseStructure
          courseId={C}
          modules={[]}
          lessons={[]}
          files={[loomFile("a", { status: "ready" }), loomFile("b", { status: "failed" })]}
        />,
      )
      expect(screen.getByText("Ready")).toBeTruthy()
      expect(screen.getByText("Failed")).toBeTruthy()
      expect(screen.queryByText("Needs a transcript")).toBeNull()
    })

    it("the transcript box names its Loom, and opens it in Loom", async () => {
      stubFetch(() => undefined)
      render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={[loomFile("a", { status: "uploaded" })]} />)
      fireEvent.click(screen.getByRole("button", { name: "Paste the transcript: Talk a" }))
      const dialog = await screen.findByRole("dialog")
      expect(within(dialog).getByRole("heading", { name: "Paste the transcript of: Talk a" })).toBeTruthy()
      const open = within(dialog).getByRole("link", { name: /Open in Loom/ })
      expect(open.getAttribute("href")).toBe(URL1)
      expect(open.getAttribute("rel")).toBe("noopener noreferrer")
    })

    it("waiting: 'Paste the transcript' and Open in Loom, no Try again", () => {
      stubFetch(() => undefined)
      render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={[loomFile("a", { status: "uploaded" })]} />)
      expect(screen.getByRole("button", { name: "Paste the transcript: Talk a" })).toBeTruthy()
      expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull()
      const open = screen.getByRole("link", { name: /Open in Loom/ })
      expect(open.getAttribute("href")).toBe(URL1)
      expect(open.getAttribute("rel")).toBe("noopener noreferrer")
    })

    it("pasting saves the text, closes the dialog and shows Reading…", async () => {
      const calls = stubFetch(() => new Response(JSON.stringify({ status: "processing" }), { status: 200 }))
      render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={[loomFile("a", { status: "uploaded" })]} />)
      fireEvent.click(screen.getByRole("button", { name: "Paste the transcript: Talk a" }))
      const dialog = await screen.findByRole("dialog")
      expect(dialog.textContent).toContain(
        "Open the Loom, click Transcript, then click Copy. Paste it here and keep the times. If Copy is grey, log in to Loom first.",
      )
      const save = within(dialog).getByRole("button", { name: "Save and read" })
      expect((save as HTMLButtonElement).disabled).toBe(true)
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Transcript" }), {
        target: { value: "0:00 A made-up line." },
      })
      fireEvent.click(save)
      await waitFor(() =>
        expect(calls).toEqual([
          { method: "PUT", url: "/api/admin/study/files/a/transcript", body: { text: "0:00 A made-up line." } },
        ]),
      )
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      expect(screen.getByText("Reading…")).toBeTruthy()
    })

    it("a refused save keeps the dialog open and shows the message", async () => {
      stubFetch(
        () =>
          new Response(
            JSON.stringify({ error: "That's too long for one Loom. Paste one video's transcript at a time." }),
            {
              status: 400,
            },
          ),
      )
      render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={[loomFile("a", { status: "uploaded" })]} />)
      fireEvent.click(screen.getByRole("button", { name: "Paste the transcript: Talk a" }))
      const dialog = await screen.findByRole("dialog")
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Transcript" }), { target: { value: "x" } })
      fireEvent.click(within(dialog).getByRole("button", { name: "Save and read" }))
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "That's too long for one Loom. Paste one video's transcript at a time.",
        ),
      )
      expect(screen.getByRole("dialog")).toBeTruthy()
    })

    it("Cancel and Escape close the dialog without saving", async () => {
      const calls = stubFetch(() => undefined)
      render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={[loomFile("a", { status: "uploaded" })]} />)
      fireEvent.click(screen.getByRole("button", { name: "Paste the transcript: Talk a" }))
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }))
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      fireEvent.click(screen.getByRole("button", { name: "Paste the transcript: Talk a" }))
      fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" })
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      expect(calls).toEqual([])
    })

    it("failed or unreadable: its reason, 'Paste again' and 'Try again' (re-reads the saved transcript)", async () => {
      const calls = stubFetch(() => new Response(JSON.stringify({ status: "processing" }), { status: 200 }))
      const reason = "We couldn't find any times in this text. Copy it from Loom's transcript panel, with the times."
      render(
        <CourseStructure
          courseId={C}
          modules={[]}
          lessons={[]}
          files={[loomFile("a", { status: "unreadable", status_reason: reason }), loomFile("b", { status: "failed" })]}
        />,
      )
      expect(screen.getByText(reason)).toBeTruthy()
      expect(screen.getByRole("button", { name: "Paste again: Talk a" })).toBeTruthy()
      expect(screen.getByRole("button", { name: "Paste again: Talk b" })).toBeTruthy()
      fireEvent.click(screen.getByRole("button", { name: "Try again: Talk a" }))
      await waitFor(() =>
        expect(calls).toEqual([{ method: "POST", url: "/api/admin/study/files/a/process", body: undefined }]),
      )
    })

    it("ready: links to its source page, keeps Open in Loom, and Paste again replaces a wrong paste", async () => {
      const calls = stubFetch(() => new Response(JSON.stringify({ status: "processing" }), { status: 200 }))
      render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={[loomFile("a", { status: "ready" })]} />)
      expect(screen.getByRole("link", { name: "Talk a" }).getAttribute("href")).toBe(
        `/admin/study/courses/${C}/files/a`,
      )
      expect(screen.getByRole("link", { name: /Open in Loom/ })).toBeTruthy()
      expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Paste again: Talk a" }))
      const dialog = await screen.findByRole("dialog")
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Transcript" }), {
        target: { value: "0:00 A made-up line." },
      })
      fireEvent.click(within(dialog).getByRole("button", { name: "Save and read" }))
      await waitFor(() =>
        expect(calls).toEqual([
          { method: "PUT", url: "/api/admin/study/files/a/transcript", body: { text: "0:00 A made-up line." } },
        ]),
      )
      await waitFor(() => expect(screen.getByText("Reading…")).toBeTruthy())
    })
  })

  it("refreshes every 5 s while a file is being read, and stops when none is", async () => {
    vi.useFakeTimers()
    stubFetch(() => undefined)
    const reading = [f("a", "a.pdf", null, null, { status: "processing" })]
    const { rerender } = render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={reading} />)
    expect(refresh).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(refresh).toHaveBeenCalledTimes(1)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(refresh).toHaveBeenCalledTimes(2)
    rerender(
      <CourseStructure
        courseId={C}
        modules={[]}
        lessons={[]}
        files={[f("a", "a.pdf", null, null, { status: "ready" })]}
      />,
    )
    await act(() => vi.advanceTimersByTimeAsync(20000))
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  // A refresh that cannot reach the server takes the whole page away, and the browser's error page comes instead.
  it("without a connection it does not, so that what he types stays", async () => {
    vi.useFakeTimers()
    cutConnection()
    const reading = [f("a", "a.pdf", null, null, { status: "processing" })]
    render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={reading} />)
    await act(() => vi.advanceTimersByTimeAsync(20000))
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(refresh).not.toHaveBeenCalled()
  })

  it("does not refresh when nothing is being read", async () => {
    vi.useFakeTimers()
    render(<CourseStructure courseId={C} modules={[]} lessons={[]} files={[f("a", "a.pdf", null, null)]} />)
    await act(() => vi.advanceTimersByTimeAsync(20000))
    expect(refresh).not.toHaveBeenCalled()
  })
})
