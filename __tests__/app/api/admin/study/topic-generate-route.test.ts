// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, auditFor, BIZ, ID, USER_ID } from "@/__tests__/helpers/study-route"

const topicMock = vi.fn()
const keepMock = vi.fn()
const outputMock = vi.fn()
const claimMock = vi.fn()
const failMock = vi.fn()
const planMock = vi.fn()
const enqueueMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-topics", () => ({
  getStudyTopic: (...a: unknown[]) => topicMock(...a),
  keepStudyTopic: (...a: unknown[]) => keepMock(...a),
}))
vi.mock("@/lib/db/study-outputs", () => ({
  getStudyTopicOutput: (...a: unknown[]) => outputMock(...a),
  claimStudyOutput: (...a: unknown[]) => claimMock(...a),
  failStudyOutput: (...a: unknown[]) => failMock(...a),
}))
// The estimate is the real one; only the reading of the courses is faked.
vi.mock("@/lib/study/topic-plan", async (orig) => ({
  ...(await orig<typeof import("@/lib/study/topic-plan")>()),
  loadTopicPlan: (...a: unknown[]) => planMock(...a),
}))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/ai-task-queue", () => ({
  enqueueStudyFileTask: vi.fn(),
  enqueueStudyGenerateTask: (...a: unknown[]) => enqueueMock(...a),
}))

import { NO_COURSE_READ } from "@/functions/src/study/generate-topic"
import { GET, POST } from "@/app/api/admin/study/topics/[id]/generate/route"
import { estimateTopic, topicSourceHash, type TopicPlan } from "@/lib/study/topic-plan"

const courses = ["a", "b"].map((id) => ({ id, source_hash: `h-${id}` }))
const PLAN: TopicPlan = { courses, passages: 80, chars: 63_000, unreadFiles: 3 }
const DRAFT = { source_hash: topicSourceHash(courses), passage_ids: ["p"], sections: [], dropped: 0 }
const FULL = estimateTopic(PLAN, null).usd
const LEFT = estimateTopic(PLAN, DRAFT).usd
const GO = { confirm: true, mode: "new", shownUsd: FULL }
const RESUME = { ...GO, mode: "resume", shownUsd: LEFT }
const path = (id: string) => `/topics/${id}/generate`
const get = (id = ID) => GET(req("GET", path(id)), params({ id }) as never)
const post = (body: unknown = GO, id = ID) => POST(req("POST", path(id), body) as never, params({ id }))
const errorOf = async (res: Response) => (await res.json()).error
const nothingStarted = () => {
  for (const m of [claimMock, keepMock, enqueueMock]) expect(m).not.toHaveBeenCalled()
}

let savedUrl: string | undefined
beforeEach(() => {
  resetStudyRoute()
  savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://production.supabase.co"
  topicMock.mockResolvedValue({ id: ID, status: "kept" })
  outputMock.mockResolvedValue(null)
  planMock.mockResolvedValue(PLAN)
  claimMock.mockResolvedValue({ id: "out-1", runToken: "run-1" })
  failMock.mockResolvedValue(undefined)
  for (const m of ["log", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
})
afterEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl
})

describe("GET /topics/[id]/generate", () => {
  expectGuards(() => get(), [topicMock, planMock, outputMock])

  it("answers the cost, the unread files and whether it carries on, and starts nothing", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ estimate: estimateTopic(PLAN, null), unreadFiles: 3, resumes: false })
    expect(topicMock).toHaveBeenCalledWith(BIZ, ID)
    expect(planMock).toHaveBeenCalledWith(BIZ)
    expect(outputMock).toHaveBeenCalledWith(BIZ, ID)
    nothingStarted()
  })

  it("after a failure, counts only what is left", async () => {
    outputMock.mockResolvedValue({ status: "failed", draft: DRAFT })
    expect(await (await get()).json()).toMatchObject({ estimate: { usd: LEFT }, resumes: true })
  })

  it("a finished page is not carried on", async () => {
    outputMock.mockResolvedValue({ status: "ready", draft: null })
    expect(await (await get()).json()).toMatchObject({ estimate: { usd: FULL }, resumes: false })
  })
})

describe("both", () => {
  it.each([
    ["GET", get],
    ["POST", (id?: string) => post(GO, id)],
  ])("%s refuses what it cannot write", async (_name, call) => {
    expect((await call("nope")).status).toBe(404)
    expect(topicMock).not.toHaveBeenCalled()

    topicMock.mockResolvedValue(null) // another business's, or gone
    expect((await call()).status).toBe(404)

    topicMock.mockResolvedValue({ id: ID, status: "dismissed" })
    const removed = await call()
    expect([removed.status, await errorOf(removed)]).toEqual([
      409,
      "You removed this topic. Add it again under the same name, then make its page.",
    ])
    expect(planMock).not.toHaveBeenCalled()

    topicMock.mockResolvedValue({ id: ID, status: "kept" })
    planMock.mockResolvedValue({ ...PLAN, courses: [] })
    const unread = await call()
    expect([unread.status, await errorOf(unread)]).toEqual([409, NO_COURSE_READ])
    nothingStarted()
  })
})

describe("POST /topics/[id]/generate", () => {
  expectGuards(() => post(), [topicMock, claimMock, enqueueMock])

  it.each(["new", "resume"])("starts a %s run, sends it once, and audits", async (mode) => {
    outputMock.mockResolvedValue({ status: "failed", draft: DRAFT })
    expect((await post(mode === "new" ? GO : RESUME)).status).toBe(200)
    expect(claimMock).toHaveBeenCalledWith(BIZ, { kind: "topic", topicId: ID, mode, userId: USER_ID })
    expect(enqueueMock.mock.calls).toEqual([[BIZ, "out-1", "run-1"]])
    expect(keepMock).not.toHaveBeenCalled()
    expect(auditFor("study.topic_page_started")).toMatchObject({
      outcome: "success",
      target: { type: "study_topic", id: ID },
    })
  })

  it("keeps a suggested topic, but not when its page could not be started", async () => {
    topicMock.mockResolvedValue({ id: ID, status: "suggested" })
    claimMock.mockResolvedValueOnce(null)
    const res = await post()
    expect([res.status, await errorOf(res)]).toEqual([
      409,
      "This page is already being written. It will be here when it is done.",
    ])
    expect(keepMock).not.toHaveBeenCalled()
    expect(enqueueMock).not.toHaveBeenCalled()
    expect((await post()).status).toBe(200)
    expect(keepMock.mock.calls).toEqual([[BIZ, ID]])
  })

  it("sends the run even when the topic could not be kept, and logs it", async () => {
    topicMock.mockResolvedValue({ id: ID, status: "suggested" })
    keepMock.mockRejectedValue(new Error("database down"))
    expect((await post()).status).toBe(200)
    expect(enqueueMock.mock.calls).toEqual([[BIZ, "out-1", "run-1"]])
    expect(vi.mocked(console.error).mock.calls.flat().map(String).join(" ")).toContain("database down")
  })

  it.each([
    ["no confirm", { ...GO, confirm: undefined }],
    ["no mode", { ...GO, mode: undefined }],
    ["no shown cost", { ...GO, shownUsd: undefined }],
    ["no body", null],
  ])("400s %s, and starts nothing", async (_name, body) => {
    expect((await post(body)).status).toBe(400)
    nothingStarted()
  })

  it.each([
    ["new", { ...GO, shownUsd: FULL - 0.01 }, FULL],
    ["resume", { ...RESUME, shownUsd: LEFT - 0.01 }, LEFT],
  ])("409s a %s run that now costs a cent more than was shown, with the new cost", async (mode, body, usd) => {
    outputMock.mockResolvedValue({ status: "failed", draft: DRAFT })
    const res = await post(body)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({
      error: "Something has changed since you opened this. Press the button again to go ahead.",
      estimate: { usd },
      unreadFiles: 3,
      resumes: mode === "resume",
    })
    nothingStarted()
  })

  it("409s carrying on when there is nothing to carry on", async () => {
    outputMock.mockResolvedValue({ status: "ready", draft: null })
    const res = await post({ ...RESUME, shownUsd: 99 })
    expect([res.status, await errorOf(res)]).toEqual([
      409,
      "This page has changed since you opened it. Look at it as it is now before you make it again.",
    ])
    nothingStarted()
  })

  it("marks the page failed with a plain reason when it cannot be sent, 502", async () => {
    enqueueMock.mockRejectedValue(new Error("queue does not exist"))
    const reason = "We couldn't start writing this. Press Try again."
    const res = await post()
    expect([res.status, await errorOf(res)]).toEqual([502, reason])
    expect(failMock).toHaveBeenCalledWith(BIZ, "out-1", "run-1", reason)
  })
})
