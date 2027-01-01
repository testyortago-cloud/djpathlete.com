// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

class NotFoundError extends Error {}
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new NotFoundError("NEXT_NOT_FOUND")
  },
  useRouter: () => ({ refresh: vi.fn() }),
}))
vi.mock("@/lib/permissions/guard", () => ({ requirePermission: vi.fn() }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenant: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/db/study-areas", async () => {
  const { STUDY_BODY_AREAS } = await import("@/lib/study/body-areas")
  return { listStudyAreas: async () => [...STUDY_BODY_AREAS] }
})
vi.mock("@/lib/db/study-topics", () => ({ getStudyTopic: vi.fn(), listStudyTopics: vi.fn() }))
vi.mock("@/lib/db/study-courses", () => ({ listStudyCourses: vi.fn() }))
vi.mock("@/lib/db/study-chunks", () => ({ listStudyPassageAreas: vi.fn() }))
vi.mock("@/lib/db/study-files", () => ({ listStudyFileSummaries: vi.fn() }))
vi.mock("@/lib/db/study-outputs", () => ({
  getStudyTopicOutput: vi.fn(),
  listStudyTopicPages: vi.fn(),
  resolveStudySources: vi.fn(),
}))
vi.mock("@/lib/db/study-questions", () => ({ countOpenStudyGaps: async () => 0, hasStudyTopicGap: vi.fn() }))
vi.mock("@/lib/db/study-line-flags", () => ({ getStudyLineFlags: vi.fn() }))
vi.mock("@/lib/db/users", () => ({ getUserById: vi.fn() }))

import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyPassageAreas } from "@/lib/db/study-chunks"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { getStudyLineFlags } from "@/lib/db/study-line-flags"
import { hasStudyTopicGap } from "@/lib/db/study-questions"
import { getStudyTopicOutput, listStudyTopicPages, resolveStudySources } from "@/lib/db/study-outputs"
import { getStudyTopic, listStudyTopics } from "@/lib/db/study-topics"
import { getUserById } from "@/lib/db/users"
import ListPage from "@/app/(admin)/admin/study/topics/page"
import Page from "@/app/(admin)/admin/study/topics/[id]/page"

const BIZ = "22222222-2222-2222-2222-222222222222"
const TOPIC = "3f2504e0-4f89-11d3-9a0c-0305e82c3301"
const row = {
  id: "out-1",
  status: "ready",
  error: null,
  generated_at: "2026-12-18T10:05:00+00:00",
  checked_at: null as string | null,
  checked_by: null as string | null,
  content: {
    covered: true,
    read_at: "2026-12-18T10:00:00Z",
    dropped: 0,
    courses: [{ course_id: "c1", title: "Shoulder" }],
    sections: {
      summary: [{ text: "A point.", cites: ["p1"], course_ids: ["c1"] }],
      agree: [],
      differ: [],
      hands_on: [],
      refer: [],
    },
  },
}
const NOTICE = "Your files have changed since this was made."
const answer = (mock: unknown, value: unknown) => vi.mocked(mock as () => Promise<unknown>).mockResolvedValue(value)
const show = async (id = TOPIC) => renderToStaticMarkup(await Page({ params: Promise.resolve({ id }) }))

beforeEach(() => {
  vi.resetAllMocks()
  answer(requirePermission, { user: { id: "me" } })
  answer(resolveAdminTenant, { businessId: BIZ, choices: [], isOperator: false })
  // Only this business has the topic.
  vi.mocked(getStudyTopic as (...a: unknown[]) => Promise<unknown>).mockImplementation(async (biz, id) =>
    biz === BIZ && id === TOPIC ? { id, title: "Serratus", body_area: "shoulder", status: "kept" } : null,
  )
  answer(getStudyTopicOutput, row)
  answer(getStudyLineFlags, { outputId: "out-1", lines: {} })
  answer(hasStudyTopicGap, false)
  answer(listStudyCourses, [{ id: "c1", title: "Shoulder" }])
  answer(resolveStudySources, new Map())
  answer(listStudyPassageAreas, [{ id: "p1", file_id: "f1", body_areas: [] }])
  answer(listStudyFileSummaries, [])
})

describe("the topic page", () => {
  it("asks for the study permission before it reads anything", async () => {
    vi.mocked(requirePermission).mockRejectedValue(new Error("NO_ACCESS"))
    await expect(show()).rejects.toThrow("NO_ACCESS")
    expect(requirePermission).toHaveBeenCalledWith("study")
    expect(getStudyTopic).not.toHaveBeenCalled()
  })

  it("an id that is not one, another business's topic and a removed one are a 404, and no page is read", async () => {
    await expect(show("nope")).rejects.toThrow(NotFoundError)
    expect(getStudyTopic).not.toHaveBeenCalled()
    answer(resolveAdminTenant, { businessId: "other", choices: [], isOperator: false })
    await expect(show()).rejects.toThrow(NotFoundError)
    answer(getStudyTopic, { id: TOPIC, status: "dismissed" })
    await expect(show()).rejects.toThrow(NotFoundError)
    expect(getStudyTopicOutput).not.toHaveBeenCalled()
  })

  it("shows what he flagged on it, and that when to refer on is a gap", async () => {
    answer(getStudyLineFlags, { outputId: "out-1", lines: { "A point.": "Not so." } })
    answer(hasStudyTopicGap, true)
    const html = await show()
    for (const words of ["Flagged as wrong", "Not so.", "It is on your list of gaps"]) expect(html).toContain(words)
  })

  it("shows the page, every read for this business", async () => {
    const html = await show()
    for (const words of ["Serratus</h1>", "Shoulder", "A point.", "Not checked yet"]) expect(html).toContain(words)
    expect(html).not.toContain(NOTICE)
    expect(html).not.toContain("on your list of gaps")
    expect(getStudyTopicOutput).toHaveBeenCalledWith(BIZ, TOPIC)
    expect(getStudyLineFlags).toHaveBeenCalledWith(BIZ, "out-1")
    expect(hasStudyTopicGap).toHaveBeenCalledWith(BIZ, TOPIC)
    expect(listStudyCourses).toHaveBeenCalledWith(BIZ)
    expect(resolveStudySources).toHaveBeenCalledWith(BIZ, ["p1"])
    expect(listStudyPassageAreas).toHaveBeenCalledWith(expect.anything(), BIZ)
    expect(listStudyFileSummaries).toHaveBeenCalledWith(BIZ)
  })

  it("says who checked it: you, or somebody else by name", async () => {
    const checked = { ...row, checked_at: "2026-12-18T12:00:00Z" }
    answer(getStudyTopicOutput, { ...checked, checked_by: "me" })
    expect(await show()).toContain("Checked by you on 18 December 2026")
    expect(getUserById).not.toHaveBeenCalled()
    answer(getStudyTopicOutput, { ...checked, checked_by: "u2" })
    answer(getUserById, { first_name: "Sam", last_name: "Lee" })
    expect(await show()).toContain("Checked by Sam Lee on 18 December 2026")
    answer(getStudyTopicOutput, { ...checked, checked_by: null })
    expect(await show()).toContain("Checked on 18 December 2026")
  })

  it("says when the files have changed, but compares nothing while it is being written", async () => {
    answer(listStudyPassageAreas, [])
    expect(await show()).toContain(NOTICE)
    vi.mocked(listStudyPassageAreas).mockClear()
    answer(getStudyTopicOutput, { ...row, status: "generating" })
    const html = await show()
    expect(html).toContain("Writing this page.")
    expect(html).toContain("A point.")
    expect(html).not.toContain(NOTICE)
    expect(listStudyPassageAreas).not.toHaveBeenCalled()
  })

  it("a suggestion can be opened, and says that making its page keeps it", async () => {
    answer(getStudyTopic, { id: TOPIC, title: "Serratus", body_area: null, status: "suggested" })
    answer(getStudyTopicOutput, null)
    const html = await show()
    expect(html).toContain("General")
    expect(html).toContain("Making its page keeps it in your list.")
    expect(html).toContain("Make page")
    expect(html).not.toContain("checked")
  })
})

describe("the Topics list", () => {
  const topic = (id: string, status = "kept") => ({ id, title: `Topic ${id}`, body_area: null, status, course_ids: [] })
  const list = async (...statuses: string[]) => {
    answer(
      listStudyTopicPages,
      statuses.map((status, i) => ({ topic_id: `t${i}`, status, content: row.content })),
    )
    return renderToStaticMarkup(await ListPage())
  }
  beforeEach(() => {
    answer(listStudyTopics, [topic("t0"), topic("t1"), topic("t2", "dismissed")])
    answer(listStudyPassageAreas, [{ id: "another", file_id: "f1", body_areas: [] }])
  })

  // The list keeps the line of a topic he removed until it is a new list. In another business it has to be one.
  it("is a new list in another business", async () => {
    answer(listStudyTopicPages, [])
    const key = async () => (await ListPage()).props.children.at(-1).key
    expect(await key()).toBe(BIZ)
    answer(resolveAdminTenant, { businessId: "other", choices: [], isOperator: false })
    expect(await key()).toBe("other")
  })

  it("compares every page with the library when none is being written; a removed topic does not count", async () => {
    expect((await list("ready", "ready", "generating")).match(/Out of date/g)).toHaveLength(2)
    expect(listStudyPassageAreas).toHaveBeenCalledWith(expect.anything(), BIZ)
    expect(listStudyFileSummaries).toHaveBeenCalledWith(BIZ)
  })

  it.each(["queued", "generating"])("reads no passages or files while one is %s", async (status) => {
    const html = await list("ready", status)
    expect(html).toContain("Being written")
    expect(html).not.toContain("Out of date")
    expect(listStudyPassageAreas).not.toHaveBeenCalled()
    expect(listStudyFileSummaries).not.toHaveBeenCalled()
  })
})
