// @vitest-environment jsdom
// Only the session and the data layer are faked: the permission check is the real one.
import { describe, it, expect, vi, beforeEach } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { renderToStaticMarkup } from "react-dom/server"
import { ADMIN, BIZ, CLIENT, COURSE, STAFF_NO_STUDY, STAFF_STUDY } from "@/__tests__/helpers/study-route"

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`)
  },
  useRouter: () => ({ refresh: vi.fn() }),
}))
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenant: vi.fn() }))
vi.mock("@/lib/db/study-areas", async () => {
  const { STUDY_BODY_AREAS } = await import("@/lib/study/body-areas")
  return { listStudyAreas: async () => [...STUDY_BODY_AREAS] }
})
vi.mock("@/lib/db/study-courses", () => ({ listStudyCourses: vi.fn() }))
vi.mock("@/lib/db/study-files", () => ({ listStudyFileSummaries: vi.fn() }))
vi.mock("@/lib/db/study-outputs", () => ({ resolveStudySources: vi.fn() }))
vi.mock("@/lib/db/study-questions", () => ({ listStudyQuestions: vi.fn(), countOpenStudyGaps: vi.fn() }))

import { auth } from "@/lib/auth"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { resolveStudySources } from "@/lib/db/study-outputs"
import { countOpenStudyGaps, listStudyQuestions } from "@/lib/db/study-questions"
import { canAccessPath } from "@/lib/permissions/registry"
import Page from "@/app/(admin)/admin/study/ask/page"

const COURSE2 = "00000000-0000-0000-0000-0000000000c2"
const READERS = [listStudyCourses, listStudyFileSummaries, listStudyQuestions, countOpenStudyGaps]
const row = {
  id: "q1",
  question: "How long?",
  body_areas: [],
  course_ids: [],
  times_asked: 1,
  last_asked_at: "2026-12-18T10:00:00+00:00",
  gap_status: null,
  answer: {
    lines: [{ text: "Hold it.", cites: ["p1", "p2"], course_ids: [COURSE] }],
    left_out: [{ text: "Never said by a course.", cites: ["p3"], reason: "unsupported" }],
    unread_files: 0,
  },
}
// jsdom has no layout, so no scrolling either.
Element.prototype.scrollIntoView = () => {}
const answer = (mock: unknown, value: unknown) => vi.mocked(mock as () => Promise<unknown>).mockResolvedValue(value)

beforeEach(() => {
  vi.resetAllMocks()
  answer(auth, ADMIN)
  answer(resolveAdminTenant, { businessId: BIZ, choices: [], isOperator: false })
  answer(listStudyCourses, [
    { id: COURSE, title: "Neck basics", notes: "private notes" },
    { id: COURSE2, title: "Hip course", notes: null },
  ])
  answer(listStudyFileSummaries, [
    { id: "f1", course_id: COURSE, status: "ready" },
    { id: "f2", course_id: COURSE, status: "failed" },
    { id: "f3", course_id: COURSE2, status: "processing" },
  ])
  answer(listStudyQuestions, [row])
  answer(countOpenStudyGaps, 0)
  answer(resolveStudySources, new Map())
})

describe("the Ask page", () => {
  it.each([
    ["nobody signed in", null, "redirect /login"],
    ["a client", CLIENT, "redirect /client/dashboard"],
    ["staff without the study permission", STAFF_NO_STUDY, "redirect /admin/no-access?from=study"],
  ])("sends %s away before anything is read", async (_who, session, where) => {
    answer(auth, session)
    await expect(Page()).rejects.toThrow(where)
    for (const read of [resolveAdminTenant, ...READERS]) expect(read).not.toHaveBeenCalled()
  })

  it("lets staff with the study permission in, through the door in front of it too", async () => {
    answer(auth, STAFF_STUDY)
    expect(renderToStaticMarkup(await Page())).toContain("How long?")
    expect(canAccessPath(STAFF_STUDY.user as never, "/admin/study/ask")).toBe(true)
    expect(canAccessPath(STAFF_NO_STUDY.user as never, "/admin/study/ask")).toBe(false)
  })

  it("reads only this business", async () => {
    await Page()
    for (const read of READERS) expect(read).toHaveBeenCalledExactlyOnceWith(BIZ)
    expect(resolveStudySources).toHaveBeenCalledExactlyOnceWith(BIZ, ["p1", "p2"])
  })

  it("another business starts with an empty panel, and never shows the first one's answer", async () => {
    let arrives = (_: Response) => {}
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => (arrives = resolve)))
    const box = () => screen.getByLabelText("Ask your courses") as HTMLTextAreaElement
    const type = (text: string) => fireEvent.change(box(), { target: { value: text } })
    const page = render(await Page())
    type("Of the first business?")
    // The same business, read again: what he typed stays.
    page.rerender(await Page())
    expect(box().value).toBe("Of the first business?")
    fireEvent.keyDown(box(), { key: "Enter" })
    expect(screen.getByRole("status").textContent).toContain("Reading your courses")

    answer(resolveAdminTenant, { businessId: "biz-2", choices: [], isOperator: false })
    page.rerender(await Page())
    expect(box().value).toBe("")
    expect(box().readOnly).toBe(false)
    expect(screen.getByRole("status").textContent).toBe("")
    type("Of the second?")
    const { answer: kept, ...view } = row
    const late = { ...view, covered: false, filtered: false, askedOf: [], points: [], unreadFiles: kept.unread_files }
    await act(async () => arrives(new Response(JSON.stringify({ answer: late, problem: null }))))
    expect(document.body.textContent).not.toContain("Your courses don't cover this.")
    expect(box().value).toBe("Of the second?")
    vi.unstubAllGlobals()
  })

  it("says which courses can be asked, and sends the browser nothing that is not shown", async () => {
    const panel = (await Page()).props.children[1]
    expect(panel.props.courses).toEqual([
      { id: COURSE, title: "Neck basics", read: true },
      { id: COURSE2, title: "Hip course", read: false },
    ])
    expect(panel.props.recent).toMatchObject([{ id: "q1", askedOn: "18 Dec 2026", leftOut: 1 }])
    expect(JSON.stringify(panel.props)).not.toContain("Never said by a course.")
  })
})
