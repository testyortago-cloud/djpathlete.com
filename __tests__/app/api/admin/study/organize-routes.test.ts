// @vitest-environment node
// Organizing: asking how things could be grouped changes nothing and costs a little, saving is one step and costs nothing.
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  resetStudyRoute,
  expectGuards,
  req,
  params,
  auditFor,
  BIZ,
  COURSE,
  ID,
  ID2,
} from "@/__tests__/helpers/study-route"

const coursesMock = vi.fn()
const courseMock = vi.fn()
const summariesMock = vi.fn()
const filesMock = vi.fn()
const passageAreasMock = vi.fn()
const firstPassagesMock = vi.fn()
const topicsMock = vi.fn()
const areasMock = vi.fn()
const arrangeCoursesMock = vi.fn()
const arrangeFilesMock = vi.fn()
const createMock = vi.fn()
const limitMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/shop/rate-limit", () => ({ rateLimit: (...a: unknown[]) => limitMock(...a) }))
vi.mock("@/lib/db/study-areas", () => ({ listStudyAreas: (...a: unknown[]) => areasMock(...a) }))
vi.mock("@/lib/db/study-topics", () => ({ listStudyTopics: (...a: unknown[]) => topicsMock(...a) }))
vi.mock("@/lib/db/study-chunks", () => ({
  listStudyPassageAreas: (_db: unknown, ...a: unknown[]) => passageAreasMock(...a),
  listStudyFirstPassages: (_db: unknown, ...a: unknown[]) => firstPassagesMock(...a),
}))
vi.mock("@/lib/db/study-courses", () => ({
  listStudyCourses: (...a: unknown[]) => coursesMock(...a),
  getStudyCourse: (...a: unknown[]) => courseMock(...a),
}))
vi.mock("@/lib/db/study-files", () => ({
  listStudyFiles: (...a: unknown[]) => filesMock(...a),
  listStudyFileSummaries: (...a: unknown[]) => summariesMock(...a),
}))
vi.mock("@/lib/db/study-folders", () => ({
  arrangeStudyCourses: (...a: unknown[]) => arrangeCoursesMock(...a),
  arrangeStudyFiles: (...a: unknown[]) => arrangeFilesMock(...a),
}))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/ai/openrouter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openrouter")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: (body: unknown) => createMock(body) } } }),
}))

import { PUT as saveCourses } from "@/app/api/admin/study/organize/route"
import { maxDuration, POST } from "@/app/api/admin/study/organize/suggest/route"
import { PUT as saveFiles } from "@/app/api/admin/study/courses/[id]/organize/route"
import { STUDY_BODY_AREAS } from "@/lib/study/body-areas"
import { SORT_LIMIT_MS } from "@/lib/study/organize"

const READERS = [coursesMock, summariesMock, filesMock, passageAreasMock, firstPassagesMock, topicsMock, areasMock]
const suggest = (body: unknown = { kind: "courses", groups: [], items: [ID, ID2] }) =>
  POST(req("POST", "/organize/suggest", body), params())
const files = (items: string[]) => suggest({ kind: "files", course_id: COURSE, groups: [], items })
const upload = (...items: string[]) => suggest({ kind: "upload", groups: ["Neck"], items })
const prompt = () => createMock.mock.calls[0][0].messages[0].content as string
const errorOf = async (res: Response) => (await res.json()).error
const GROUPS = [{ title: "Knee", items: [0, 1] }]

beforeEach(() => {
  resetStudyRoute()
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
  limitMock.mockReturnValue({ ok: true })
  areasMock.mockResolvedValue([...STUDY_BODY_AREAS])
  coursesMock.mockResolvedValue([
    { id: ID, title: "Knee pain", body_areas: ["hip"] },
    { id: ID2, title: "Private course", body_areas: [] },
  ])
  summariesMock.mockResolvedValue([{ id: "f1", course_id: ID }])
  passageAreasMock.mockResolvedValue(Array.from({ length: 5 }, () => ({ file_id: "f1", body_areas: ["knee"] })))
  topicsMock.mockResolvedValue([
    { title: "ACL", status: "kept", course_ids: [ID] },
    { title: "Removed", status: "dismissed", course_ids: [ID] },
    { title: "Whiplash", status: "suggested", course_ids: [ID2] },
  ])
  filesMock.mockResolvedValue([
    { id: ID, original_name: "scan 4.pdf" },
    { id: ID2, original_name: "video.mp4" },
  ])
  firstPassagesMock.mockResolvedValue([{ id: "p1", file_id: ID, text: `Return to\n sport ${"word ".repeat(60)}end` }])
  courseMock.mockResolvedValue({ id: COURSE })
  arrangeCoursesMock.mockResolvedValue(true)
  arrangeFilesMock.mockResolvedValue(true)
  createMock.mockResolvedValue({
    choices: [{ message: { content: `{"groups":[{"title":"Knee","items":[1,2]}]}` }, finish_reason: "stop" }],
    usage: { cost: 0.0002 },
  })
})

describe("POST /organize/suggest", () => {
  expectGuards(suggest, [...READERS, createMock])

  it("has the time it needs", () => {
    expect(maxDuration * 1000).toBeGreaterThanOrEqual(SORT_LIMIT_MS + 30_000)
  })

  it("tells of each course its body areas and topics, not one he removed, and reads this business only", async () => {
    const res = await suggest()
    expect(await res.json()).toEqual({ groups: GROUPS })
    expect(prompt()).toContain(
      `[1] "Knee pain. About: Hip and groin, Knee, ACL"\n[2] "Private course. About: Whiplash"`,
    )
    for (const reader of [coursesMock, summariesMock, passageAreasMock, topicsMock, areasMock])
      expect(reader).toHaveBeenCalledWith(BIZ)
  })

  it("tells of each file its first words, and only the name of one that is not read", async () => {
    expect((await files([ID, ID2])).status).toBe(200)
    expect(prompt()).toContain(`[1] "scan 4.pdf. About: Return to sport word`)
    expect(prompt()).not.toContain("end")
    expect(prompt()).toContain(`[2] "video.mp4"`)
    expect(filesMock).toHaveBeenCalledWith(BIZ, COURSE)
    expect(firstPassagesMock).toHaveBeenCalledWith(BIZ, COURSE)
  })

  it("tells of files that are not uploaded their names, and reads nothing", async () => {
    expect((await upload("a.pdf", "b.pdf")).status).toBe(200)
    expect(prompt()).toContain(`[1] "a.pdf"\n[2] "b.pdf"`)
    expect(prompt()).toContain(`["Neck"]`)
    for (const reader of READERS) expect(reader).not.toHaveBeenCalled()
  })

  it.each([
    ["a course", () => suggest({ kind: "courses", groups: [], items: [ID, COURSE] })],
    ["a file", () => files([ID, COURSE])],
  ])("404s %s that is not his, and asks the model nothing", async (_name, call) => {
    expect((await call()).status).toBe(404)
    expect(createMock).not.toHaveBeenCalled()
  })

  it("400s a body that is wrong, in words he can read when it is too much", async () => {
    expect((await suggest({ kind: "courses", groups: [] })).status).toBe(400)
    const res = await upload(...Array(301).fill("a.pdf"))
    expect(res.status).toBe(400)
    expect(await errorOf(res)).toBe("That is more than can be sorted at once. The most is 300.")
    expect(createMock).not.toHaveBeenCalled()
  })

  it("429s when it is asked too often, before anything is read or spent", async () => {
    limitMock.mockReturnValue({ ok: false })
    const res = await suggest()
    expect(res.status).toBe(429)
    expect(await errorOf(res)).toContain("Wait 10 minutes")
    for (const m of [...READERS, createMock]) expect(m).not.toHaveBeenCalled()
  })

  it("puts what was spent on the audit row, no names, and nothing of it on the answer", async () => {
    const res = await upload("My private course.pdf", "b.pdf")
    expect(res.headers.get("x-audit-arrangement")).toBeNull()
    const row = auditFor("study.arrangement_suggested")
    expect(row).toMatchObject({
      outcome: "success",
      metadata: { kind: "upload", items: 2, groups: 1, cost_usd: 0.0002 },
    })
    expect(JSON.stringify(row)).not.toMatch(/private|Knee/)
  })

  it.each([
    [402, "The AI balance is empty. Top it up, then try again. You can still sort them yourself."],
    [400, "Study could not suggest anything just now. Try again, or sort them yourself."],
  ])("502s when the model answers %i, and says what he can do", async (status, error) => {
    createMock.mockRejectedValue(Object.assign(new Error("Private course"), { status }))
    const res = await suggest()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(error)
    expect(auditFor("study.arrangement_suggested")).toMatchObject({ outcome: "failure", metadata: { cost_usd: 0 } })
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("Private course")
  })
})

const WAS = { groups: [], rest: [ID2, COURSE] }
const ARRANGEMENT = { groups: [{ id: ID, title: "Knee", items: [ID2] }], rest: [COURSE], was: WAS }
const CHANGED =
  "Something here was changed after you opened this page, so nothing was saved. Look at it as it is now, then make your changes again."

describe("PUT /organize", () => {
  const save = (body: unknown = ARRANGEMENT) => saveCourses(req("PUT", "/organize", body), params())
  expectGuards(save, [arrangeCoursesMock])

  it("saves what is on the screen for this business, and says how many folders, not their names", async () => {
    expect((await save()).status).toBe(204)
    expect(arrangeCoursesMock.mock.calls).toEqual([[BIZ, ARRANGEMENT]])
    const row = auditFor("study.courses_arranged")
    expect(row.outcome).toBe("success")
    expect(JSON.stringify(row)).toContain("1 folders")
    expect(JSON.stringify(row)).not.toContain("Knee")
  })

  it("400s a folder without a name, and a page that does not say what it showed", async () => {
    expect((await save({ groups: [{ id: ID, title: " ", items: [] }], rest: [], was: WAS })).status).toBe(400)
    expect((await save({ groups: [], rest: [] })).status).toBe(400)
    expect(arrangeCoursesMock).not.toHaveBeenCalled()
  })

  it("409s in plain words when the folders were changed since", async () => {
    arrangeCoursesMock.mockResolvedValue(false)
    const res = await save()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe(CHANGED)
    expect(auditFor("study.courses_arranged").outcome).toBe("failure")
  })
})

describe("PUT /courses/[id]/organize", () => {
  const save = (id = COURSE, body: unknown = ARRANGEMENT) =>
    saveFiles(req("PUT", `/courses/${id}/organize`, body), params({ id }))
  expectGuards(save, [courseMock, arrangeFilesMock])

  it("saves what is on the screen for this course", async () => {
    expect((await save()).status).toBe(204)
    expect(arrangeFilesMock.mock.calls).toEqual([[BIZ, COURSE, ARRANGEMENT]])
    expect(auditFor("study.files_arranged")).toMatchObject({ outcome: "success", target: { id: COURSE } })
  })

  it("409s in plain words when the modules were changed since", async () => {
    arrangeFilesMock.mockResolvedValue(false)
    const res = await save()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe(CHANGED)
  })

  it("404s a course that is not his, and an id that is none", async () => {
    courseMock.mockResolvedValue(null)
    expect((await save()).status).toBe(404)
    expect(courseMock).toHaveBeenCalledWith(BIZ, COURSE)
    expect((await save("nope")).status).toBe(404)
    expect(arrangeFilesMock).not.toHaveBeenCalled()
  })
})
