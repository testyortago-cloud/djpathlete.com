// @vitest-environment jsdom
// What he sees on the way to a Study page, when it could not be opened, and when it is not there.
import { describe, it, expect, vi, beforeEach } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"

const refresh = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }))
const getSession = vi.fn()
vi.mock("next-auth/react", () => ({ getSession: () => getSession() }))
const hardNavigate = vi.fn()
vi.mock("@/lib/hard-navigate", () => ({ hardNavigate: (url: string) => hardNavigate(url) }))

import AdminError from "@/app/(admin)/admin/error"
import StudyError from "@/app/(admin)/admin/study/error"
import StudyLoading from "@/app/(admin)/admin/study/loading"
import StudyNotFound from "@/app/(admin)/admin/study/not-found"
import CourseLoading from "@/app/(admin)/admin/study/courses/[id]/loading"
import TopicsLoading from "@/app/(admin)/admin/study/topics/loading"

const heading = () => screen.getByRole("heading").textContent
const back = () => screen.getByRole("link", { name: "Back to Study" }).getAttribute("href")

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  getSession.mockResolvedValue({ user: {} })
})

describe("on the way", () => {
  // The browser scrolls back only as far as there is a page, and it does so while this one is there.
  it("says that it is loading, and is higher than any page: else a reload loses the place where he was", () => {
    render(<StudyLoading />)
    const high = /\bmin-h-\[(\d+)px\]/.exec(screen.getByRole("status", { name: "Loading" }).className)
    expect(Number(high?.[1])).toBeGreaterThanOrEqual(100_000)
  })

  it("is the same from a course to a file, and from the topics to one", () => {
    expect([CourseLoading, TopicsLoading]).toEqual([StudyLoading, StudyLoading])
  })
})

describe("a page that could not be opened", () => {
  const error = Object.assign(new Error("x"), { digest: "123" })

  it("says what to do, and leads back to Study", () => {
    const { container } = render(<StudyError error={error} reset={vi.fn()} />)
    expect(heading()).toBe("This page could not be opened")
    expect(container.textContent).toContain(
      "Press Try again. If it still does not open, try again in a few minutes, or send the reference below to support.",
    )
    expect(container.textContent).toContain("Error reference: 123")
    expect(back()).toBe("/admin/study")
  })

  // Drawing the same answer again gives the same error.
  it.each([
    ["Study", StudyError],
    ["every other admin page", AdminError],
  ])("Try again asks the server for the page: %s", (_where, Page) => {
    const reset = vi.fn()
    render(<Page error={error} reset={reset} />)
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it("when he is signed out it goes to the sign-in page, as on the other admin pages", async () => {
    getSession.mockResolvedValue(null)
    render(<StudyError error={error} reset={vi.fn()} />)
    await vi.waitFor(() => expect(hardNavigate).toHaveBeenCalledWith(expect.stringMatching(/^\/login/)))
  })
})

it("a course, a topic or a file that is gone: says why it can be, and leads back to Study", () => {
  const { container } = render(<StudyNotFound />)
  expect(heading()).toBe("This is not here any more")
  expect(container.textContent).toContain("It was deleted, or the link is an old one. All that you have is in Study.")
  expect(back()).toBe("/admin/study")
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
})
