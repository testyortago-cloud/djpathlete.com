// @vitest-environment jsdom
// The organize pages: moving things by hand or as Study suggests, then saving it, and undoing that.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { THERE } from "./connection"

type Shown = { action?: { label: string; onClick: () => void } }
const toast = { success: vi.fn(), error: vi.fn() }
vi.mock("sonner", () => ({
  toast: { success: (...a: unknown[]) => toast.success(...a), error: (...a: unknown[]) => toast.error(...a) },
}))
const push = vi.fn()
const refresh = vi.fn()
const router = { push, refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

// Dragging cannot be done in jsdom, so the DndContext hands its onDragEnd to the test.
let drop: (e: unknown) => void
vi.mock("@dnd-kit/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@dnd-kit/core")>()),
  DndContext: ({ onDragEnd, children }: { onDragEnd: (e: unknown) => void; children: ReactNode }) => {
    drop = onDragEnd
    return <>{children}</>
  },
}))

import { Arrange } from "@/components/admin/study/Arrange"

const API = "/api/admin/study"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const ITEMS = [
  { id: "a", name: "ACL" },
  { id: "b", name: "Neck pain", under: "A mentor" },
  { id: "c", name: "Whiplash" },
]
const START = { groups: [{ id: "g1", title: "Knee" }], place: { a: "g1", b: null, c: null } }
/** As the server gets it when nothing was changed. */
const BEFORE = { groups: [{ id: "g1", title: "Knee", items: ["a"] }], rest: ["b", "c"] }
const EMPTY = { groups: [], place: { a: null, b: null, c: null } }

type Reply = [body: object | null, status?: number]
function stubFetch(...replies: Reply[]) {
  const calls: { method: string; url: string; body: unknown }[] = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (method === "OPTIONS") return THERE()
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const [body, status = 200] = replies.length > 1 ? replies.shift()! : replies[0]
    return new Response(body && JSON.stringify(body), { status })
  })
  return calls
}
const SAVED: Reply = [null, 204]
const suggestion = (...groups: [title: string, ...items: number[]][]): Reply => [
  { groups: groups.map(([title, ...items]) => ({ title, items })) },
]

const show = (props: Partial<Parameters<typeof Arrange>[0]> = {}) =>
  render(<Arrange items={ITEMS} start={START} back="/admin/study" {...props} />)
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement
const press = (name: string | RegExp) => fireEvent.click(button(name))
const alert = () => screen.getByRole("alert").textContent
/** Each card by its name, with what is in it. */
const cards = () =>
  screen.getAllByRole("region").map((card) => [
    card.getAttribute("aria-label"),
    ...within(card)
      .queryAllByRole("button", { name: /^Move / })
      .map((b) => b.getAttribute("aria-label")!.slice(5)),
  ])
async function move(name: string, to: string | RegExp) {
  const trigger = button(`Move ${name}`)
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: to }))
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe("a page that is drawn again", () => {
  it("shows what is saved now when that is not what it showed, as for another business", async () => {
    const calls = stubFetch(SAVED)
    const { rerender } = show()
    await move("Whiplash", "Knee")
    const theirs = { groups: [{ id: "t1", title: "Theirs" }], place: { z: "t1" } }
    rerender(<Arrange items={[{ id: "z", name: "Their course" }]} start={theirs} back="/admin/study" />)
    expect(cards()).toEqual([["Theirs", "Their course"], ["Not in a folder"]])
    expect(button("Save").disabled).toBe(true)
    expect(calls).toEqual([])
  })

  it("keeps what he did when nothing else changed", async () => {
    const { rerender } = show()
    await move("Whiplash", "Knee")
    rerender(<Arrange items={[...ITEMS]} start={structuredClone(START)} back="/admin/study" />)
    expect(cards()[0]).toEqual(["Knee", "ACL", "Whiplash"])
  })
})

describe("moving things himself", () => {
  it("shows what is in each folder, and what is in none", () => {
    show()
    expect(cards()).toEqual([
      ["Knee", "ACL"],
      ["Not in a folder", "Neck pain", "Whiplash"],
    ])
    expect(screen.getByText("A mentor")).toBeTruthy()
    expect(button("Save").disabled).toBe(true)
    expect(screen.getByText("Nothing changed yet.")).toBeTruthy()
  })

  it("Move offers the other places only, and says where it went", async () => {
    show()
    fireEvent.pointerDown(button("Move ACL"), { button: 0, ctrlKey: false })
    const menu = within(await screen.findByRole("menu"))
    expect(menu.getAllByRole("menuitem").map((i) => i.textContent!.trim())).toEqual(["Not in a folder", "New folder…"])
    fireEvent.click(menu.getByRole("menuitem", { name: "Not in a folder" }))
    expect(cards()).toEqual([["Knee"], ["Not in a folder", "ACL", "Neck pain", "Whiplash"]])
    expect(screen.getByText("ACL: not in a folder.")).toBeTruthy()
    await move("Whiplash", "Knee")
    expect(cards()[0]).toEqual(["Knee", "Whiplash"])
    expect(screen.getByText("Whiplash moved to Knee.")).toBeTruthy()
  })

  it("dragging does the same, and nothing when it is let go on its own card or outside of one", () => {
    show()
    act(() => drop({ active: { id: "a" }, over: { id: "g1" } }))
    expect(screen.getAllByRole("status").map((s) => s.textContent)).toEqual(["", ""])
    act(() => drop({ active: { id: "b" }, over: { id: "g1" } }))
    expect(cards()[0]).toEqual(["Knee", "ACL", "Neck pain"])
    act(() => drop({ active: { id: "a" }, over: { id: "none" } }))
    act(() => drop({ active: { id: "b" }, over: null }))
    expect(cards()).toEqual([
      ["Knee", "Neck pain"],
      ["Not in a folder", "ACL", "Whiplash"],
    ])
  })

  it("a new folder is ready for its name, and can't be saved without one", async () => {
    const calls = stubFetch(SAVED)
    show()
    await move("Neck pain", "New folder…")
    const boxes = () => screen.getAllByLabelText("Name of the folder") as HTMLInputElement[]
    await waitFor(() => expect(document.activeElement).toBe(boxes()[1]))
    press("Save")
    expect(alert()).toBe("Give every folder a name first.")
    expect(calls).toEqual([])
    fireEvent.change(boxes()[1], { target: { value: " Neck " } })
    press("Save")
    await waitFor(() => expect(calls).toHaveLength(1))
    const [, neck] = (calls[0].body as typeof BEFORE).groups
    expect(neck).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), title: "Neck", items: ["b"] })
  })

  it("removing a folder keeps what is in it, says so, and leaves a keyboard somewhere", async () => {
    show()
    press("Remove Knee")
    expect(cards()).toEqual([["Not in a folder", "ACL", "Neck pain", "Whiplash"]])
    expect(screen.getByText("Knee removed. What was in it is not in a folder.")).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(button("New folder")))
  })

  it("a module with lessons says what stays in it, and can't be removed", () => {
    const stays = "1 lesson with 2 files. It stays in this module."
    show({ courseId: COURSE, start: { ...START, groups: [{ id: "g1", title: "Week 1", stays }] } })
    expect(screen.getByText(stays)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Remove Week 1" })).toBeNull()
  })

  it("is nothing to save when he put it back", async () => {
    show()
    await move("ACL", "Not in a folder")
    expect(button("Save").disabled).toBe(false)
    await move("ACL", "Knee")
    expect(button("Save").disabled).toBe(true)
  })

  it("asks before the tab is closed only while there is something to save", async () => {
    const closing = () => {
      const e = new Event("beforeunload", { cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    show()
    expect(closing()).toBe(false)
    await move("ACL", "Not in a folder")
    expect(closing()).toBe(true)
  })
})

describe("letting Study suggest it", () => {
  it("with no folders there is one button, for everything. Nothing is saved by it", async () => {
    const calls = stubFetch(suggestion(["Neck", 1, 2]))
    show({ start: EMPTY })
    expect(screen.queryByRole("button", { name: /^Sort/ })).toBeNull()
    press("Suggest folders for me")
    await screen.findByText(
      "2 courses sorted, 1 left for you. Change what you like. Nothing is saved until you press Save.",
    )
    expect(cards()).toEqual([
      ["Neck", "Neck pain", "Whiplash"],
      ["Not in a folder", "ACL"],
    ])
    expect(calls).toEqual([
      {
        method: "POST",
        url: `${API}/organize/suggest`,
        body: { kind: "courses", groups: [], items: ["a", "b", "c"] },
      },
    ])
  })

  it("sorts only what is in no folder into the folders that are there", async () => {
    const calls = stubFetch(suggestion(["knee", 1], ["Neck", 0]))
    show()
    press("Sort the 2 courses not in a folder")
    await screen.findByText(/^2 courses sorted\. Change/)
    expect(cards()).toEqual([["Knee", "ACL", "Whiplash"], ["Neck", "Neck pain"], ["Not in a folder"]])
    expect(calls[0].body).toEqual({ kind: "courses", groups: ["Knee"], items: ["b", "c"] })
  })

  it("sorts everything again as if there were no folders", async () => {
    const calls = stubFetch(suggestion(["Neck", 1, 2]))
    show()
    expect(document.body.textContent).not.toMatch(/\$|cost/i)
    press("Sort everything again")
    await waitFor(() => expect(cards()[0]).toEqual(["Neck", "Neck pain", "Whiplash"]))
    expect(cards()).toHaveLength(2)
    expect(calls[0].body).toEqual({ kind: "courses", groups: [], items: ["a", "b", "c"] })
  })

  it("asks about the files of its course, and tells of a module that stays", async () => {
    const calls = stubFetch(suggestion(["Week 1", 0]))
    show({ courseId: COURSE, start: { ...START, groups: [{ id: "g1", title: "Week 1", stays: "1 lesson." }] } })
    press("Sort everything again")
    await screen.findByText(/^1 file sorted, 2 left/)
    expect(calls[0].body).toEqual({ kind: "files", course_id: COURSE, groups: ["Week 1"], items: ["a", "b", "c"] })
  })

  it("says so when nothing goes together", async () => {
    stubFetch(suggestion())
    show({ start: EMPTY })
    press("Suggest folders for me")
    await screen.findByText("Study found no folder for them. You can move them yourself.")
    expect(button("Save").disabled).toBe(true)
  })

  it("says why it can't, and leaves everything as it was", async () => {
    stubFetch([{ error: "The AI balance is empty." }, 502])
    show()
    press("Sort everything again")
    await waitFor(() => expect(alert()).toBe("The AI balance is empty."))
    expect(cards()[0]).toEqual(["Knee", "ACL"])
    expect(button("Sort everything again").disabled).toBe(false)
  })
})

describe("saving", () => {
  it("sends the whole arrangement and what it was, goes back, and Undo sends the one from before", async () => {
    const AFTER = { groups: [{ id: "g1", title: "Knee", items: ["a", "c"] }], rest: ["b"] }
    const calls = stubFetch(SAVED)
    show()
    await move("Whiplash", "Knee")
    press("Save")
    await waitFor(() => expect(push).toHaveBeenCalledWith("/admin/study"))
    expect(calls).toEqual([
      {
        method: "PUT",
        url: `${API}/organize`,
        body: { ...AFTER, was: BEFORE },
      },
    ])
    expect(refresh).toHaveBeenCalledTimes(1)
    const [said, { action }] = toast.success.mock.calls[0] as [string, Shown]
    expect([said, action!.label]).toEqual(["Saved", "Undo"])
    action!.onClick()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("It is as it was before"))
    expect(calls[1]).toEqual({ method: "PUT", url: `${API}/organize`, body: { ...BEFORE, was: AFTER } })
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2))
  })

  it("of a course goes to that course", async () => {
    const calls = stubFetch(SAVED)
    show({ courseId: COURSE, back: `/admin/study/courses/${COURSE}` })
    await move("Whiplash", "Knee")
    press("Save")
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/admin/study/courses/${COURSE}`))
    expect(calls[0].url).toBe(`${API}/courses/${COURSE}/organize`)
  })

  it("stays with what he did when it is refused, and can be pressed again", async () => {
    stubFetch([{ error: "Something went wrong." }, 500], SAVED)
    show()
    await move("Whiplash", "Knee")
    press("Save")
    await waitFor(() => expect(alert()).toBe("Something went wrong."))
    expect(cards()[0]).toEqual(["Knee", "ACL", "Whiplash"])
    expect(push).not.toHaveBeenCalled()
    press("Save")
    await waitFor(() => expect(push).toHaveBeenCalled())
  })

  it("when something was changed since, it can be shown as it is now, with nothing left of what he did", async () => {
    const CHANGED = "Something here was changed after you opened this page."
    stubFetch([{ error: CHANGED }, 409])
    const { rerender } = show()
    await move("Whiplash", "Knee")
    press("Save")
    await waitFor(() => expect(alert()).toContain(CHANGED))
    expect(push).not.toHaveBeenCalled()
    press("Show it as it is now")
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    // What the refresh brings.
    const start = { groups: [...START.groups, { id: "g2", title: "Neck" }], place: { ...START.place, b: "g2" } }
    rerender(<Arrange items={ITEMS} start={start} back="/admin/study" />)
    expect(cards()).toEqual([
      ["Knee", "ACL"],
      ["Neck", "Neck pain"],
      ["Not in a folder", "Whiplash"],
    ])
    expect(alert()).toBe("")
    expect(button("Save").disabled).toBe(true)
  })

  it("there is no such button when it is not saved for another reason", async () => {
    stubFetch([{ error: "Something went wrong." }, 500])
    show()
    await move("Whiplash", "Knee")
    press("Save")
    await waitFor(() => expect(alert()).toBe("Something went wrong."))
    expect(screen.queryByRole("button", { name: "Show it as it is now" })).toBeNull()
  })

  it("says when Undo did not work", async () => {
    stubFetch(SAVED, [{ error: "No." }, 500])
    show()
    await move("Whiplash", "Knee")
    press("Save")
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    ;(toast.success.mock.calls[0][1] as Shown).action!.onClick()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("No."))
  })

  it("says that it can't be undone when something was changed after it", async () => {
    stubFetch(SAVED, [{ error: "Something here was changed after you opened this page." }, 409])
    show()
    await move("Whiplash", "Knee")
    press("Save")
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    ;(toast.success.mock.calls[0][1] as Shown).action!.onClick()
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Something was changed after that, so it can't be undone."),
    )
  })

  it("Cancel goes back and saves nothing", async () => {
    const calls = stubFetch(SAVED)
    show()
    await move("Whiplash", "Knee")
    press("Cancel")
    expect(push).toHaveBeenCalledWith("/admin/study")
    expect(calls).toEqual([])
  })
})
