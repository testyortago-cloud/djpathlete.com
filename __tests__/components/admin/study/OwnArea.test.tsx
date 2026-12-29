// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { THERE } from "./connection"

const toast = { success: vi.fn(), error: vi.fn() }
vi.mock("sonner", () => ({
  toast: { success: (m: string) => toast.success(m), error: (m: string) => toast.error(m) },
}))
const push = vi.fn()
const refresh = vi.fn()
const router = { push, refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { AddArea, DeleteArea } from "@/components/admin/study/OwnArea"

const API = "/api/admin/study/areas"
const CALF = { code: "own-0a1b2c3d", label: "Calf and shin" } as const
type Reply = [body: object | null, status?: number]
const COST: Reply = [{ estimate: { usd: 0.01, label: "about $0.01" } }]

function stubFetch(replies: Record<string, Reply[]>) {
  const calls: { method: string; url: string; body: unknown }[] = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (method === "OPTIONS") return THERE()
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const queue = replies[method]
    const [body, status = 200] = queue.length > 1 ? queue.shift()! : queue[0]
    return new Response(body && JSON.stringify(body), { status })
  })
  return calls
}
const box = () => within(screen.getByRole("dialog"))
const name = () => box().getByLabelText("Name of the area") as HTMLInputElement
const addButton = () => box().getByRole("button", { name: "Add area" }) as HTMLButtonElement
async function fillIn(label: string) {
  fireEvent.click(screen.getByRole("button", { name: "Add an area" }))
  await box().findByText("Study will look for it in all your files.")
  fireEvent.change(name(), { target: { value: label } })
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe("adding an area", () => {
  it("says what it does, shows no price, and is off until there is a name", async () => {
    const calls = stubFetch({ GET: [COST] })
    render(<AddArea />)
    await fillIn(" a ")
    expect(addButton().disabled).toBe(true)
    expect(screen.getByRole("dialog").textContent).not.toMatch(/\$|cost|price/i)
    fireEvent.change(name(), { target: { value: "Calf" } })
    expect(addButton().disabled).toBe(false)
    expect(calls).toEqual([{ method: "GET", url: API, body: undefined }])
  })

  it.each([
    [2, `"Calf and shin" added. Study found it in 2 courses.`],
    [1, `"Calf and shin" added. Study found it in 1 course.`],
    [0, `"Calf and shin" added. Study found no course about it yet.`],
  ])("sends the name with the cost it was opened at, and says it is in %i courses", async (courses, said) => {
    const calls = stubFetch({ GET: [COST], POST: [[{ area: CALF, courses }, 201]] })
    const onAdded = vi.fn()
    render(<AddArea onAdded={onAdded} />)
    await fillIn(CALF.label)
    fireEvent.click(addButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(said))
    expect(calls.at(-1)).toEqual({
      method: "POST",
      url: API,
      body: { label: CALF.label, confirm: true, shownUsd: 0.01 },
    })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(onAdded).toHaveBeenCalledWith(CALF)
    expect(refresh).toHaveBeenCalled()
  })

  it("stays open with what he typed when it is refused, says why, and can be tried again", async () => {
    const taken = `You already have an area called "Calf".`
    stubFetch({
      GET: [COST],
      POST: [
        [{ error: taken }, 409],
        [{ area: CALF, courses: 1 }, 201],
      ],
    })
    render(<AddArea />)
    await fillIn("calf")
    fireEvent.click(addButton())
    await waitFor(() => expect(box().getByRole("alert").textContent).toBe(taken))
    expect(name().value).toBe("calf")
    await box().findByText("Study will look for it in all your files.")
    fireEvent.change(name(), { target: { value: CALF.label } })
    fireEvent.click(addButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    // Opened anew it says nothing of the last time.
    fireEvent.click(screen.getByRole("button", { name: "Add an area" }))
    expect(name().value).toBe("")
    expect(box().queryByText(taken)).toBeNull()
  })

  it("says why there is no cost, and stays off", async () => {
    const reading = "Study is reading your files at the moment. Add the area when that is done."
    stubFetch({ GET: [[{ error: reading }, 409]] })
    render(<AddArea />)
    fireEvent.click(screen.getByRole("button", { name: "Add an area" }))
    await box().findByText(reading)
    fireEvent.change(name(), { target: { value: "Calf" } })
    expect(addButton().disabled).toBe(true)
  })
})

describe("deleting an area", () => {
  it("asks first, then goes to the Study page without it", async () => {
    const calls = stubFetch({ DELETE: [[null, 204]] })
    render(<DeleteArea area={CALF} />)
    fireEvent.click(screen.getByRole("button", { name: "Delete area" }))
    const ask = await screen.findByRole("alertdialog")
    expect(ask.textContent).toContain(`Delete "Calf and shin"?`)
    expect(ask.textContent).toContain("Your courses, files and topics stay.")
    expect(calls).toEqual([])
    fireEvent.click(within(ask).getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(push).toHaveBeenCalledWith("/admin/study"))
    expect(calls).toEqual([{ method: "DELETE", url: `${API}/${CALF.code}`, body: undefined }])
    expect(refresh).toHaveBeenCalled()
  })
})
