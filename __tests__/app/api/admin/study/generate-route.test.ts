// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  resetStudyRoute,
  expectGuards,
  req,
  params,
  auditFor,
  BIZ,
  COURSE,
  ID,
  USER_ID,
} from "@/__tests__/helpers/study-route"

const getCourseMock = vi.fn()
const getOutputMock = vi.fn()
const claimMock = vi.fn()
const failMock = vi.fn()
const planMock = vi.fn()
const enqueueMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-courses", () => ({ getStudyCourse: (...a: unknown[]) => getCourseMock(...a) }))
vi.mock("@/lib/db/study-outputs", () => ({
  getStudyOutput: (...a: unknown[]) => getOutputMock(...a),
  claimStudyOutput: (...a: unknown[]) => claimMock(...a),
  failStudyOutput: (...a: unknown[]) => failMock(...a),
}))
// The estimate is the real one; only the reading of the course is faked.
vi.mock("@/lib/study/overview-plan", async (orig) => ({
  ...(await orig<typeof import("@/lib/study/overview-plan")>()),
  loadOverviewPlan: (...a: unknown[]) => planMock(...a),
}))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/ai-task-queue", () => ({
  enqueueStudyFileTask: vi.fn(),
  enqueueStudyGenerateTask: (...a: unknown[]) => enqueueMock(...a),
}))

import { GET, POST } from "@/app/api/admin/study/courses/[id]/generate/route"

const START_FAILED = "We couldn't start writing this. Press Try again."
const NOTHING_READ = "None of this course's files have been read yet."
const PLAN = {
  parts: [
    { module_id: "m1", source_hash: "h1", words: 10_000 },
    { module_id: "m2", source_hash: "h2", words: 10_000 },
  ],
  unreadFiles: 6,
}
/** What PLAN costs from nothing, and with module 1 already written. */
const FULL = 0.333525
const LEFT = 0.222025
const GO = { kind: "overview", confirm: true, mode: "new", shownUsd: FULL }
const DRAFT = { modules: [{ module_id: "m1", source_hash: "h1" }], course: null, unread_files: 0 }
const RESUME = { ...GO, mode: "resume", shownUsd: LEFT }
const path = (id: string) => `/courses/${id}/generate`
const post = (body: unknown = GO, id = COURSE) => POST(req("POST", path(id), body) as never, params({ id }))
const get = (query = "?kind=overview", id = COURSE) =>
  GET(req("GET", path(id) + query), { params: Promise.resolve({ id }) })
const errorOf = async (res: Response) => (await res.json()).error

let savedUrl: string | undefined
beforeEach(() => {
  resetStudyRoute()
  savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://epzuvzkokzqtzomeyoha.supabase.co"
  getCourseMock.mockResolvedValue({ id: COURSE })
  getOutputMock.mockResolvedValue(null)
  planMock.mockResolvedValue(PLAN)
  claimMock.mockResolvedValue({ id: ID, runToken: "run-1" })
  failMock.mockResolvedValue(undefined)
  enqueueMock.mockResolvedValue(undefined)
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl
})

describe("GET /courses/[id]/generate", () => {
  expectGuards(() => get(), [getCourseMock, planMock, getOutputMock])

  it("answers the cost, the unread files and whether it carries on, and starts nothing", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      estimate: { usd: expect.closeTo(FULL, 10), label: "about $0.34" },
      unreadFiles: 6,
      resumes: false,
    })
    expect(planMock).toHaveBeenCalledWith(BIZ, COURSE)
    expect(getOutputMock).toHaveBeenCalledWith(BIZ, COURSE, "overview")
    expect(claimMock).not.toHaveBeenCalled()
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it("after a failure, counts only the modules left", async () => {
    getOutputMock.mockResolvedValue({ status: "failed", draft: DRAFT })
    const body = await (await get()).json()
    expect(body.resumes).toBe(true)
    expect(body.estimate.usd).toBeCloseTo(LEFT, 10)
  })

  it.each([
    ["failed before anything was saved", { status: "failed", draft: null }],
    ["finished", { status: "ready", draft: null }],
  ])("a run that %s is not carried on", async (_name, output) => {
    getOutputMock.mockResolvedValue(output)
    const body = await (await get()).json()
    expect(body.resumes).toBe(false)
    expect(body.estimate.usd).toBeCloseTo(FULL, 10)
  })

  it("404s a malformed id, and another business's course", async () => {
    expect((await get("?kind=overview", "nope")).status).toBe(404)
    expect(getCourseMock).not.toHaveBeenCalled()
    getCourseMock.mockResolvedValue(null)
    expect((await get()).status).toBe(404)
    expect(getCourseMock).toHaveBeenCalledWith(BIZ, COURSE)
    expect(planMock).not.toHaveBeenCalled()
  })

  it("400s any kind but overview", async () => {
    expect((await get("")).status).toBe(400)
    expect((await get("?kind=slides")).status).toBe(400)
  })

  it("409s when none of the files have been read", async () => {
    planMock.mockResolvedValue({ parts: [], unreadFiles: 6 })
    const res = await get()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe(NOTHING_READ)
  })
})

describe("POST /courses/[id]/generate", () => {
  expectGuards(() => post(), [getCourseMock, claimMock, enqueueMock])

  it.each(["new", "resume"])("starts a %s run, sends it once, and audits", async (mode) => {
    getOutputMock.mockResolvedValue({ status: "failed", draft: DRAFT })
    const res = await post(mode === "new" ? GO : RESUME)
    expect(res.status).toBe(200)
    expect(claimMock).toHaveBeenCalledWith(BIZ, { courseId: COURSE, kind: "overview", mode, userId: USER_ID })
    expect(enqueueMock.mock.calls).toEqual([[BIZ, ID, "run-1"]])
    expect(auditFor("study.overview_started")).toMatchObject({
      outcome: "success",
      target: { type: "study_course", id: COURSE },
    })
  })

  it.each([
    ["no confirm", { kind: "overview", mode: "new" }],
    ["confirm false", { ...GO, confirm: false }],
    ["confirm as text", { ...GO, confirm: "true" }],
    ["another kind", { ...GO, kind: "audio" }],
    ["no mode", { ...GO, mode: undefined }],
    ["no shown cost", { ...GO, shownUsd: undefined }],
    ["a shown cost below 0", { ...GO, shownUsd: -1 }],
    ["a shown cost that is not a number", { ...GO, shownUsd: "0.29" }],
    ["an endless shown cost", { ...GO, shownUsd: Infinity }],
    ["no body", undefined],
  ])("400s %s, and spends nothing", async (_name, body) => {
    expect((await post(body ?? null)).status).toBe(400)
    expect(claimMock).not.toHaveBeenCalled()
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it("404s a malformed id, and another business's course, starting nothing", async () => {
    expect((await post(GO, "nope")).status).toBe(404)
    getCourseMock.mockResolvedValue(null)
    expect((await post()).status).toBe(404)
    expect(getCourseMock).toHaveBeenCalledWith(BIZ, COURSE)
    expect(claimMock).not.toHaveBeenCalled()
  })

  it("409s when nothing has been read, starting nothing", async () => {
    planMock.mockResolvedValue({ parts: [], unreadFiles: 6 })
    const res = await post()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe(NOTHING_READ)
    expect(claimMock).not.toHaveBeenCalled()
  })

  it.each([
    ["new", { ...GO, shownUsd: FULL - 0.01 }, FULL, false],
    ["resume", { ...RESUME, shownUsd: LEFT - 0.01 }, LEFT, true],
  ])("409s a %s run that now costs a cent more than was shown, with the new cost", async (_m, body, usd, resumes) => {
    getOutputMock.mockResolvedValue({ status: "failed", draft: DRAFT })
    const res = await post(body)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: "The cost has changed. Please check it again.",
      estimate: { usd: expect.closeTo(usd, 10), label: expect.any(String) },
      unreadFiles: 6,
      resumes,
    })
    expect(claimMock).not.toHaveBeenCalled()
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it.each([
    ["is the same", FULL],
    ["went up by less than a cent", FULL - 0.009],
    ["went down", FULL + 0.2],
  ])("starts when the cost %s", async (_name, shownUsd) => {
    expect((await post({ ...GO, shownUsd })).status).toBe(200)
    expect(enqueueMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["finished", { status: "ready", draft: null }],
    ["being written", { status: "generating", draft: DRAFT }],
    ["failed with nothing saved", { status: "failed", draft: null }],
    ["gone", null],
  ])("409s carrying on a run that is %s, starting nothing, whatever cost was shown", async (_name, output) => {
    getOutputMock.mockResolvedValue(output)
    const res = await post({ ...RESUME, shownUsd: 99 })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: "This overview has changed since you opened this. Please check it again.",
    })
    expect(claimMock).not.toHaveBeenCalled()
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it("409s carrying on a run someone else moved first", async () => {
    getOutputMock.mockResolvedValue({ status: "failed", draft: DRAFT })
    claimMock.mockResolvedValue(null)
    expect((await post(RESUME)).status).toBe(409)
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it("409s when one is already being written, sending nothing", async () => {
    claimMock.mockResolvedValue(null)
    const res = await post()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe("The overview is already being written.")
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it("marks the row failed with a plain reason when it cannot be sent, 502", async () => {
    enqueueMock.mockRejectedValue(new Error("queue does not exist"))
    const res = await post()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(START_FAILED)
    expect(failMock).toHaveBeenCalledWith(BIZ, ID, "run-1", START_FAILED)
  })

  it("on the dev clone, starts the run but sends nothing", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://anjvztjiokcgiyhobknq.supabase.co"
    expect((await post()).status).toBe(200)
    expect(claimMock).toHaveBeenCalled()
    expect(enqueueMock).not.toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("study:generate-local"))
  })
})
