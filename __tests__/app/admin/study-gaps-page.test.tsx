// @vitest-environment jsdom
// Only the session and the data layer are faked: the permission check is the real one.
import { describe, it, expect, vi, beforeEach } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { ADMIN, BIZ, CLIENT, STAFF_NO_STUDY, STAFF_STUDY } from "@/__tests__/helpers/study-route"

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`)
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenant: vi.fn() }))
// The other three pages only have to open, with nothing in them.
vi.mock("@/lib/db/study-areas", async () => {
  const { STUDY_BODY_AREAS } = await import("@/lib/study/body-areas")
  return { listStudyAreas: async () => [...STUDY_BODY_AREAS] }
})
vi.mock("@/lib/db/study-chunks", () => ({ listStudyPassageAreas: async () => [] }))
vi.mock("@/lib/db/study-courses", () => ({ listStudyCourses: async () => [] }))
vi.mock("@/lib/db/study-files", () => ({ listStudyFileSummaries: async () => [] }))
vi.mock("@/lib/db/study-folders", () => ({ listStudyFolders: async () => [] }))
vi.mock("@/lib/db/study-modules", () => ({ listStudyModuleSummaries: async () => [] }))
vi.mock("@/lib/db/study-outputs", () => ({
  listStudyTopicPages: async () => [],
  resolveStudySources: async () => new Map(),
}))
vi.mock("@/lib/db/study-topics", () => ({ listStudyTopics: async () => [] }))
vi.mock("@/lib/db/study-questions", () => ({
  countOpenStudyGaps: vi.fn(),
  listStudyGaps: vi.fn(),
  listStudyQuestions: async () => [],
}))

import { auth } from "@/lib/auth"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { countOpenStudyGaps, listStudyGaps } from "@/lib/db/study-questions"
import { canAccessPath } from "@/lib/permissions/registry"
import AskPage from "@/app/(admin)/admin/study/ask/page"
import CoursesPage from "@/app/(admin)/admin/study/page"
import GapsPage, { metadata } from "@/app/(admin)/admin/study/gaps/page"
import TopicsPage from "@/app/(admin)/admin/study/topics/page"

const answer = (mock: unknown, value: unknown) => vi.mocked(mock as () => Promise<unknown>).mockResolvedValue(value)
const gap = (id: string, gap_status: string) => ({
  id,
  question: `Question ${id}?`,
  times_asked: 2,
  created_at: "2026-12-17T10:00:00+00:00",
  last_asked_at: "2026-12-18T10:00:00+00:00",
  gap_status,
})

beforeEach(() => {
  vi.resetAllMocks()
  answer(auth, ADMIN)
  answer(resolveAdminTenant, { businessId: BIZ, choices: [], isOperator: false })
  answer(listStudyGaps, [gap("a", "open"), gap("b", "drafted"), gap("c", "open"), gap("d", "dismissed")])
  answer(countOpenStudyGaps, 5)
})

describe("the Gaps page", () => {
  it.each([
    ["nobody signed in", null, "redirect /login"],
    ["a client", CLIENT, "redirect /client/dashboard"],
    ["staff without the study permission", STAFF_NO_STUDY, "redirect /admin/no-access?from=study"],
  ])("sends %s away before anything is read", async (_who, session, where) => {
    answer(auth, session)
    await expect(GapsPage()).rejects.toThrow(where)
    for (const read of [resolveAdminTenant, listStudyGaps]) expect(read).not.toHaveBeenCalled()
  })

  it("lets staff with the study permission in, through the door in front of it too", async () => {
    answer(auth, STAFF_STUDY)
    render(await GapsPage())
    expect(screen.getByText("Question a?")).toBeTruthy()
    expect(canAccessPath(STAFF_STUDY.user as never, "/admin/study/gaps")).toBe(true)
    expect(canAccessPath(STAFF_NO_STUDY.user as never, "/admin/study/gaps")).toBe(false)
  })

  it.each([
    ["the admin", ADMIN, 3],
    ["staff who may open the blog", { user: { ...STAFF_STUDY.user, permissions: { study: true, blog: true } } }, 3],
    ["staff who may not", STAFF_STUDY, 0],
  ])("has the button for a post on every row to study for %s: %#", async (_who, session, buttons) => {
    answer(auth, session)
    render(await GapsPage())
    expect(screen.getAllByText("Dismiss")).toHaveLength(3)
    expect(screen.queryAllByText("Draft a post")).toHaveLength(buttons)
  })

  it("reads only this business, and says what the page is for", async () => {
    render(await GapsPage())
    expect(listStudyGaps).toHaveBeenCalledExactlyOnceWith(BIZ)
    expect(metadata.title).toBe("Gaps | Study | Admin | DJP Athlete")
    expect(
      screen.getByText("Questions your courses don't answer yet. Study them next, or turn them into a post."),
    ).toBeTruthy()
    expect(screen.getAllByText("17 Dec 2026")).not.toHaveLength(0)
  })

  it("counts only the open ones on the switch, not the drafted or the dismissed", async () => {
    render(await GapsPage())
    expect(screen.getByRole("link", { current: "page", name: "Gaps, 2 to study" })).toBeTruthy()
  })
})

it("the other three Study pages show how many are open in this business too", async () => {
  for (const [name, Page] of [
    ["Topics", TopicsPage],
    ["Ask", AskPage],
  ] as const) {
    render(await Page())
    expect(screen.getByRole("link", { current: "page" }).textContent).toBe(name)
    expect(screen.getByRole("link", { name: "Gaps, 5 to study" })).toBeTruthy()
    expect(countOpenStudyGaps).toHaveBeenLastCalledWith(BIZ)
    cleanup()
  }
  expect(countOpenStudyGaps).toHaveBeenCalledTimes(2)
  // This one reads the whole list for its cards, and counts the open ones in it.
  render(await CoursesPage())
  expect(screen.getByRole("link", { current: "page" }).textContent).toBe("Courses")
  expect(screen.getByRole("link", { name: "Gaps, 2 to study" })).toBeTruthy()
  expect(listStudyGaps).toHaveBeenCalledExactlyOnceWith(BIZ)
})
