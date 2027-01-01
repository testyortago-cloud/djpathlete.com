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
const passagesMock = vi.fn()
const enqueueMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-courses", () => ({ getStudyCourse: (...a: unknown[]) => getCourseMock(...a) }))
const listFilesMock = vi.fn()
vi.mock("@/lib/db/study-files", async (orig) => ({
  ...(await orig<typeof import("@/lib/db/study-files")>()),
  listStudyFiles: (...a: unknown[]) => listFilesMock(...a),
}))
vi.mock("@/lib/db/study-outputs", () => ({
  getStudyOutput: (...a: unknown[]) => getOutputMock(...a),
  claimStudyOutput: (...a: unknown[]) => claimMock(...a),
  failStudyOutput: (...a: unknown[]) => failMock(...a),
}))
// The estimate is the real one; only the reading of the course is faked.
vi.mock("@/lib/study/overview-plan", async (orig) => ({
  ...(await orig<typeof import("@/lib/study/overview-plan")>()),
  loadOverviewPlan: (...a: unknown[]) => planMock(...a),
  loadCoursePassages: (...a: unknown[]) => passagesMock(...a),
}))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/ai-task-queue", () => ({
  enqueueStudyFileTask: vi.fn(),
  enqueueStudyGenerateTask: (...a: unknown[]) => enqueueMock(...a),
}))

import { sourceHash } from "@/lib/study/overview-plan"
import { GET, POST } from "@/app/api/admin/study/courses/[id]/generate/route"

const START_FAILED = "We couldn't start writing this. Press Try again."
const NOTHING_READ = "None of this course's files have been read yet. Press Read files first."
const PLAN = {
  parts: [
    { module_id: "m1", source_hash: "h1", words: 10_000, longest: 400 },
    { module_id: "m2", source_hash: "h2", words: 10_000, longest: 400 },
  ],
  unreadFiles: 6,
}
/** What PLAN costs from nothing, and with module 1 already written. */
const FULL = 0.70752
const LEFT = 0.46336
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
      estimate: { usd: expect.closeTo(FULL, 10), label: "up to about $0.71" },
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

  it("400s any kind that cannot be made", async () => {
    expect((await get("")).status).toBe(400)
    expect((await get("?kind=slides")).status).toBe(400)
    expect((await get("?kind=toString")).status).toBe(400)
  })

  it("409s when none of the files have been read", async () => {
    planMock.mockResolvedValue({ parts: [], unreadFiles: 6 })
    listFilesMock.mockResolvedValue([{ id: "f1", status: "uploaded" }])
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
    ["another kind", { ...GO, kind: "slides" }],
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
    listFilesMock.mockResolvedValue([{ id: "f1", status: "uploaded" }])
    const res = await post()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe(NOTHING_READ)
    expect(claimMock).not.toHaveBeenCalled()
  })

  // "Read files" sends only uploaded and failed files, so with nothing else it is not on the page to be pressed.
  it("a course whose files could not all be read points at Try again, not at the Read files button that is gone", async () => {
    const NONE_READABLE =
      "None of this course's files could be read. Press Try again on a file, or add a copy that is easier to read."
    planMock.mockResolvedValue({ parts: [], unreadFiles: 0 })
    listFilesMock.mockResolvedValue([
      { id: "f1", status: "unreadable" },
      { id: "f2", status: "ready" },
    ])
    for (const res of [await get(), await post()]) {
      expect(res.status).toBe(409)
      expect(await errorOf(res)).toBe(NONE_READABLE)
    }
    expect(claimMock).not.toHaveBeenCalled()
  })

  it.each(["uploaded", "failed"])(
    "keeps 'Press Read files first' when a file is still %s next to one that could not be read",
    async (status) => {
      planMock.mockResolvedValue({ parts: [], unreadFiles: 1 })
      listFilesMock.mockResolvedValue([
        { id: "f1", status: "unreadable" },
        { id: "f2", status },
      ])
      expect(await errorOf(await get())).toBe(NOTHING_READ)
    },
  )

  // None of these has a "Read files" button on the page to press: it sends none of them.
  const PASTE =
    'None of this course\'s files have been read yet. Go to "Files" and paste the transcript of a Loom first.'
  const COMING = "None of this course's files have been read yet. Wait until Study has read one."
  const loom = { id: "l1", kind: "loom", status: "uploaded" }
  it.each([
    ["Looms with no transcript", [loom, { ...loom, id: "l2" }], PASTE],
    [
      "a Loom with no transcript, next to one that could not be read",
      [loom, { id: "f1", status: "unreadable" }],
      PASTE,
    ],
    ["a file being read", [{ id: "f1", status: "processing" }], COMING],
    ["a file being read, next to a Loom with no transcript", [loom, { id: "f1", status: "processing" }], COMING],
    ["a file on its way up", [{ id: "f1", status: "uploading", created_at: new Date().toISOString() }], COMING],
    [
      "an upload that stopped",
      [{ id: "f1", status: "uploading", created_at: "2026-01-01T00:00:00Z" }],
      "None of this course's files have been read yet. An upload stopped. Delete it and add the file again.",
    ],
    [
      "a Loom with no transcript, next to a PDF to read",
      [loom, { id: "f1", kind: "pdf", status: "uploaded" }],
      NOTHING_READ,
    ],
  ])("says what to do when all it has is %s", async (_, files, said) => {
    planMock.mockResolvedValue({ parts: [], unreadFiles: 1 })
    listFilesMock.mockResolvedValue(files)
    for (const res of [await get(), await post()]) {
      expect(res.status).toBe(409)
      expect(await errorOf(res)).toBe(said)
    }
    expect(claimMock).not.toHaveBeenCalled()
  })

  it("a course with no files at all says to add files first, not to press Read files (which is not there)", async () => {
    planMock.mockResolvedValue({ parts: [], unreadFiles: 0 })
    listFilesMock.mockResolvedValue([])
    for (const res of [await get(), await post()]) {
      expect(res.status).toBe(409)
      expect(await errorOf(res)).toBe("This course has no files yet. Add files first.")
    }
    expect(listFilesMock).toHaveBeenCalledWith(BIZ, COURSE)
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
      error: "Something has changed since you opened this. Press the button again to go ahead.",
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
      error: "This overview has changed since you opened this page. Look at it as it is now before you make it again.",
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
    expect(await errorOf(res)).toBe("The overview is already being written. It will be here when it is done.")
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

describe("the report, through the same route", () => {
  const word = "word ".repeat(1_000)
  const passage = (id: string) => ({ id: `${id}-0`, file_id: id, position: 0, text: word })
  const done = { modules: [{ chapters: [{ source_hash: sourceHash(["f1-0"]) }] }], unread_files: 0 }
  // Two chapters of one passage of 1,000 words: 2,700 tokens read and 6,300 written (44 lines of 75, and 3,000), each.
  // Each line is checked with that passage: 44 x (2,950 x $2/M + 40 x $10/M).
  const EACH = 0.0054 + 0.063 + 0.2772
  const REPORT = { kind: "report", confirm: true, mode: "new", shownUsd: 2 * EACH }
  beforeEach(() => {
    const files = ["f1", "f2"].map((id) => ({ id, kind: "pdf", lesson_id: null }))
    const modules = [{ module_id: "m1", source_hash: "h", passages: files.map((f) => passage(f.id)) }]
    passagesMock.mockResolvedValue({ files, modules, unreadFiles: 1 })
  })

  it("GET shows its own cost, from its own row", async () => {
    const res = await get("?kind=report")
    expect(await res.json()).toEqual({
      estimate: { usd: expect.closeTo(2 * EACH, 10), label: "up to about $0.70" },
      unreadFiles: 1,
      resumes: false,
    })
    expect(getOutputMock).toHaveBeenCalledWith(BIZ, COURSE, "report")
    expect(passagesMock).toHaveBeenCalledWith(BIZ, COURSE)
    expect(planMock).not.toHaveBeenCalled()
  })

  it("POST starts it, sends it, and audits it as a report", async () => {
    expect((await post(REPORT)).status).toBe(200)
    expect(claimMock).toHaveBeenCalledWith(BIZ, { courseId: COURSE, kind: "report", mode: "new", userId: USER_ID })
    expect(enqueueMock.mock.calls).toEqual([[BIZ, ID, "run-1"]])
    expect(auditFor("study.report_started")).toMatchObject({ outcome: "success", metadata: { kind: "report" } })
  })

  it.each([
    ["a kind that cannot be made", { ...REPORT, kind: "slides" }, "slides"],
    ["a kind that only looks like one", { ...REPORT, kind: "toString" }, "toString"],
    ["no body", null, null],
  ])("a refused start with %s is audited with what was asked for", async (_name, body, kind) => {
    expect((await post(body)).status).toBe(400)
    expect(auditFor("study.overview_started")).toMatchObject({ outcome: "failure", metadata: { kind } })
  })

  it("carrying on counts only the chapters left", async () => {
    getOutputMock.mockResolvedValue({ status: "failed", draft: done })
    expect((await (await get("?kind=report")).json()).estimate.usd).toBeCloseTo(EACH, 10)
    expect((await post({ ...REPORT, mode: "resume", shownUsd: EACH })).status).toBe(200)
  })

  it("another business's course is a 404, and nothing is read or started", async () => {
    getCourseMock.mockResolvedValue(null)
    expect((await get("?kind=report")).status).toBe(404)
    expect((await post(REPORT)).status).toBe(404)
    expect(passagesMock).not.toHaveBeenCalled()
    expect(claimMock).not.toHaveBeenCalled()
  })

  it("says which one is already being written", async () => {
    claimMock.mockResolvedValue(null)
    expect(await errorOf(await post(REPORT))).toBe(
      "The report is already being written. It will be here when it is done.",
    )
  })
})

describe("the audio, through the same route", () => {
  const REPORT_FIRST = "Make the report first. The audio is made from it."
  const lines = Array.from({ length: 10 }, () => ({ text: "word ".repeat(12).trim(), cites: ["p1"] }))
  const content = { modules: [{ chapters: [{ title: "Neck", sections: [{ key: "teaching", lines }] }] }] }
  const START = { kind: "audio", confirm: true, mode: "new", shownUsd: 1 }
  const outputs = (report: unknown, audio: unknown = null) =>
    getOutputMock.mockImplementation(async (_b, _c, kind) => (kind === "report" ? report : audio))

  it("GET shows its own cost, worked out from the finished report, and no unread files", async () => {
    outputs({ status: "generating", content })
    const body = await (await get("?kind=audio")).json()
    // 10 lines, and 121 words at 110 a minute.
    expect(body).toEqual({
      estimate: { usd: expect.closeTo(10 * 0.00335 + (121 / 110) * 0.0136, 10), label: "up to about $0.05" },
      unreadFiles: 0,
      resumes: false,
    })
    expect(getOutputMock).toHaveBeenCalledWith(BIZ, COURSE, "report")
    expect(planMock).not.toHaveBeenCalled()
  })

  it("POST starts it, sends it, and audits it as audio", async () => {
    outputs({ status: "ready", content })
    expect((await post(START)).status).toBe(200)
    expect(claimMock).toHaveBeenCalledWith(BIZ, { courseId: COURSE, kind: "audio", mode: "new", userId: USER_ID })
    expect(enqueueMock.mock.calls).toEqual([[BIZ, ID, "run-1"]])
    expect(auditFor("study.audio_started")).toMatchObject({ outcome: "success", metadata: { kind: "audio" } })
  })

  it.each([
    ["no report", null],
    ["a report never finished", { status: "failed", content: null }],
    ["a report with no lines", { status: "ready", content: { modules: [] } }],
  ])("409s with %s, in the tab's own words, starting nothing", async (_name, report) => {
    outputs(report)
    for (const res of [await get("?kind=audio"), await post(START)]) {
      expect(res.status).toBe(409)
      expect(await errorOf(res)).toBe(REPORT_FIRST)
    }
    expect(claimMock).not.toHaveBeenCalled()
  })

  it("another business's course is a 404, and nothing is read or started", async () => {
    getCourseMock.mockResolvedValue(null)
    expect((await get("?kind=audio")).status).toBe(404)
    expect((await post(START)).status).toBe(404)
    expect(getOutputMock).not.toHaveBeenCalled()
    expect(claimMock).not.toHaveBeenCalled()
  })

  it("says it is already being made", async () => {
    outputs({ status: "ready", content })
    claimMock.mockResolvedValue(null)
    expect(await errorOf(await post(START))).toBe("The audio is already being made. It will be here when it is done.")
  })
})
