// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const refresh = vi.fn()
const router = { refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { LineFoot, WriteUpFlagsContext } from "@/components/admin/study/LineFlag"
import { PointList } from "@/components/admin/study/Points"
import { THERE } from "./connection"

const LINE = "Hold it for 30 s."
const source = { label: "a.pdf, page 4", href: "/f1?page=4", pictureUrl: null }
const foot = (lines: Record<string, string | null> | null, text = LINE) => (
  <WriteUpFlagsContext value={lines && { outputId: "o1", lines }}>
    <LineFoot line={{ text, sources: [source] }} />
  </WriteUpFlagsContext>
)
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const box = () => within(screen.getByRole("dialog", { name: "This reads wrong" }))
const note = () => box().getByRole("textbox", { name: "What is wrong with it? (optional)" }) as HTMLTextAreaElement

let sent: { method: string; url: string; body: unknown }[]
const stubFetch = (reply: () => Response | Promise<Response>) =>
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "OPTIONS") return THERE()
    sent.push({ method: init.method!, url, body: JSON.parse(String(init.body)) })
    return reply()
  })
beforeEach(() => {
  vi.clearAllMocks()
  sent = []
  stubFetch(() => new Response(null, { status: 204 }))
})
afterEach(() => vi.unstubAllGlobals())

const FLAGS = "/api/admin/study/outputs/o1/flags"

it("where nothing can be flagged, as in an answer, there are only the sources", () => {
  render(<PointList points={[{ text: LINE, sources: [source] }]} />)
  expect(screen.getByRole("link", { name: "a.pdf, page 4" })).toBeTruthy()
  expect(screen.queryByRole("button")).toBeNull()
})

it("flags the line on the screen with his note, and nothing before he says so", async () => {
  render(foot({}))
  expect(screen.getByRole("link", { name: "a.pdf, page 4" })).toBeTruthy()
  fireEvent.click(button(`This reads wrong: ${LINE}`))
  expect(box().getByText(LINE)).toBeTruthy()
  expect(box().queryByRole("button", { name: "Take the flag off" })).toBeNull()
  expect(sent).toEqual([])
  fireEvent.change(note(), { target: { value: "It is 45." } })
  fireEvent.click(box().getByRole("button", { name: "Flag this line" }))
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
  expect(sent).toEqual([{ method: "PUT", url: FLAGS, body: { line: LINE, note: "It is 45." } }])
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(toast.success).toHaveBeenCalledWith("Flagged")
})

// A report made again puts another paragraph in the same place. His note is about the one he opened the box on.
it("an open box never turns into one about another line", () => {
  const { rerender } = render(foot({}))
  fireEvent.click(button(`This reads wrong: ${LINE}`))
  fireEvent.change(note(), { target: { value: "It is 45." } })
  rerender(foot({}, "Rest for a day."))
  expect(screen.queryByRole("dialog")).toBeNull()
  fireEvent.click(button("This reads wrong: Rest for a day."))
  expect(note().value).toBe("")
})

it("a flagged line says so and shows the note, which he can change", async () => {
  render(foot({ [LINE]: "It is 45." }))
  expect(document.body.textContent).toContain("Your note: It is 45.")
  fireEvent.click(button(`Flagged as wrong: ${LINE}`))
  expect(note().value).toBe("It is 45.")
  fireEvent.change(note(), { target: { value: "" } })
  fireEvent.click(box().getByRole("button", { name: "Save" }))
  await waitFor(() => expect(sent).toEqual([{ method: "PUT", url: FLAGS, body: { line: LINE, note: "" } }]))
})

it("without a note only the flag shows, and it comes off again", async () => {
  render(foot({ [LINE]: null }))
  expect(document.body.textContent).not.toContain("Your note")
  fireEvent.click(button(/^Flagged as wrong/))
  fireEvent.click(box().getByRole("button", { name: "Take the flag off" }))
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
  expect(sent).toEqual([{ method: "DELETE", url: FLAGS, body: { line: LINE } }])
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("another line's flag is not this one's", () => {
  render(foot({ "Hold it for 45 s.": "Other" }))
  expect(button(/^This reads wrong/)).toBeTruthy()
  expect(document.body.textContent).not.toContain("Other")
})

it("when it is refused it says why, keeps what he typed, and shows the page as it is now", async () => {
  stubFetch(() => new Response(JSON.stringify({ error: "Made again." }), { status: 409 }))
  render(foot({}))
  fireEvent.click(button(/^This reads wrong/))
  fireEvent.change(note(), { target: { value: "It is 45." } })
  fireEvent.click(box().getByRole("button", { name: "Flag this line" }))
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
  expect(toast.error).toHaveBeenCalledWith("Made again.")
  expect(toast.success).not.toHaveBeenCalled()
  expect(note().value).toBe("It is 45.")
})

it("the button is the same one when the page comes back, so the keyboard is still on it", () => {
  const { rerender } = render(foot({}))
  const before = button(/^This reads wrong/)
  rerender(foot({ [LINE]: null }))
  expect(button(/^Flagged as wrong/)).toBe(before)
})

it("names a long paragraph by its start only", () => {
  const long = "A paragraph of a report. ".repeat(20)
  render(foot({}, long))
  expect(button(/^This reads wrong/).getAttribute("aria-label")).toBe(`This reads wrong: ${long.slice(0, 80)}…`)
})
