// @vitest-environment node
// The route and the real search behind it (findPassages, pickResults): only the database and the embedding are faked.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  ADMIN,
  authMock,
  BIZ,
  COURSE,
  expectGuards,
  ID,
  ID2,
  recordAuditMock,
  req,
  resetStudyRoute,
  resolveTenantMock,
} from "@/__tests__/helpers/study-route"

const coursesMock = vi.fn()
const filesMock = vi.fn()
const matchMock = vi.fn()
const sourcesMock = vi.fn()
const embedMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/db/study-courses", () => ({ listStudyCourses: (...a: unknown[]) => coursesMock(...a) }))
vi.mock("@/lib/db/study-files", () => ({ listStudyFileSummaries: (...a: unknown[]) => filesMock(...a) }))
vi.mock("@/lib/db/study-chunks", () => ({ matchStudyChunks: (_db: unknown, ...a: unknown[]) => matchMock(...a) }))
vi.mock("@/lib/db/study-outputs", () => ({ resolveStudySources: (...a: unknown[]) => sourcesMock(...a) }))
vi.mock("@/lib/ai/embeddings", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/embeddings")>()),
  embedText: (...a: unknown[]) => embedMock(...a),
}))

import { maxDuration, POST } from "@/app/api/admin/study/search/route"
import { MAX_ATTEMPTS, REQUEST_TIMEOUT_MS } from "@/lib/ai/embeddings"
import { rateLimit } from "@/lib/shop/rate-limit"

const WORDS = "winging Zebulon"
const OTHER_BIZ = "33333333-3333-3333-3333-333333333333"
const COURSE2 = "00000000-0000-0000-0000-0000000000c2"
const VECTOR = [0.1, 0.2]
const FAILED = "Something went wrong searching your courses. Press Try again."
const search = (body: unknown = { words: WORDS }) => POST(req("POST", "/search", body))
const errorOf = async (res: Response) => (await res.json()).error

const passage = (id: string, course_id: string, more = {}) => ({
  ...{ id, business_id: BIZ, course_id, file_id: `file-${course_id}`, text: "The wing.", page_number: 4 },
  ...{ start_seconds: null, snapshot_path: "secret/path.webp", score: 0.0321, similarity: 0.5432 },
  ...more,
})
const FOUND = [passage(ID2, COURSE2), passage(ID, COURSE)]
const file = (id: string, course_id: string, status = "ready") => ({ id, course_id, status })
const READY = [COURSE, COURSE2].map((c) => file(`file-${c}`, c))
const logged: string[] = []

beforeEach(() => {
  resetStudyRoute()
  // Somebody new each time, because the limit counts per person for as long as the module lives.
  authMock.mockResolvedValue({ user: { ...ADMIN.user, id: crypto.randomUUID() } })
  logged.length = 0
  for (const m of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, m).mockImplementation((...args) => void logged.push(args.map((a) => a?.stack ?? a).join(" ")))
  }
  coursesMock.mockImplementation(async (biz: string) =>
    biz === BIZ
      ? [
          { id: COURSE, title: "Neck basics", notes: "private" },
          { id: COURSE2, title: "Neck again" },
        ]
      : [],
  )
  filesMock.mockImplementation(async (biz: string) => (biz === BIZ ? READY : [file("theirs", "their course")]))
  matchMock.mockImplementation(async (biz: string, { courseIds }: { courseIds: string[] }) =>
    (biz === BIZ ? FOUND : []).filter((p) => courseIds.includes(p.course_id)),
  )
  sourcesMock.mockImplementation(async (biz: string, ids: string[]) =>
    biz === BIZ
      ? new Map(
          FOUND.filter((p) => ids.includes(p.id)).map((p) => [
            p.id,
            {
              ...{ courseId: p.course_id, fileId: p.file_id, fileName: "neck.pdf", page: 4, seconds: null },
              pictureOf: p.id,
            },
          ]),
        )
      : new Map(),
  )
  embedMock.mockResolvedValue(VECTOR)
})
afterEach(() => vi.useRealTimers())

describe("POST /search", () => {
  expectGuards(() => search(), [coursesMock, filesMock, matchMock, embedMock, sourcesMock])

  it("answers with the courses in order, each with its results, and with nothing private", async () => {
    const res = await search({ words: `  ${WORDS} ` })
    expect(res.status).toBe(200)
    const result = (id: string, course: string) => ({
      id,
      label: "neck.pdf, page 4",
      href: `/admin/study/courses/${course}/files/file-${course}?page=4`,
      pictureUrl: `/api/admin/study/passages/${id}/picture`,
      words: [
        { text: "The ", marked: false },
        { text: "wing", marked: true },
        { text: ".", marked: false },
      ],
      // His second word is not in "The wing.", and the row says so.
      missing: ["Zebulon"],
    })
    expect(await res.json()).toEqual({
      courses: [
        { id: COURSE2, title: "Neck again", results: [result(ID2, COURSE2)] },
        { id: COURSE, title: "Neck basics", results: [result(ID, COURSE)] },
      ],
      unreadFiles: 0,
    })
    expect(embedMock).toHaveBeenCalledWith(WORDS)
  })

  it("searches all the courses, and each by itself, for all body areas", async () => {
    await search()
    expect(matchMock.mock.calls.map(([biz, o]) => [biz, o.courseIds, o.areas, o.embedding])).toEqual(
      [[COURSE, COURSE2], [COURSE], [COURSE2]].map((courses) => [BIZ, courses, [], VECTOR]),
    )
  })

  // The database's own word search keeps them apart, so a big course would lose the passages with another form.
  it.each([
    ["Serratus scapula", "Serratus or scapula or scapular"],
    ["Scapular tilt", "scapula or scapular or tilt"],
    ["Humeral head", "humerus or humeri or humeral or head"],
    ["ulnae", "ulna or ulnar"],
    ["labral", "labrum or labra or labral"],
    ["thorax", "thorax or thoracic"],
    ["spines", "spine or spines or spinal"],
    ["radius", "radius or radii or radial"],
    ["scapulothoracic", "scapulothoracic"],
  ])("a search for %j asks the database for %j, and for what he means as he typed it", async (words, query) => {
    await search({ words })
    expect(matchMock.mock.calls.map(([, o]) => o.query)).toEqual([query, query, query])
    expect(embedMock).toHaveBeenCalledWith(words)
  })

  it("does not say that a page about the scapula lacks it when the page says scapular", async () => {
    matchMock.mockResolvedValue([passage(ID, COURSE, { text: "Scapular tilt." })])
    const { courses } = await (await search({ words: "scapula" })).json()
    expect(courses[0].results[0]).toMatchObject({
      words: [
        { text: "Scapular", marked: true },
        { text: " tilt.", marked: false },
      ],
      missing: [],
    })
  })

  it("has nothing of another business", async () => {
    resolveTenantMock.mockResolvedValue({ businessId: OTHER_BIZ, choices: [], isOperator: false })
    expect(await (await search()).json()).toEqual({ courses: [], unreadFiles: 0 })
    for (const m of [coursesMock, filesMock, matchMock, sourcesMock]) {
      expect(m).toHaveBeenCalled()
      for (const [biz] of m.mock.calls) expect(biz).toBe(OTHER_BIZ)
    }
  })

  it("leaves out what is in a file that is not ready, and says how many there are", async () => {
    const unread = ["uploading", "uploaded", "processing", "unreadable", "failed"]
    filesMock.mockResolvedValue([file(`file-${COURSE}`, COURSE), ...unread.map((s) => file(s, COURSE, s))])
    // Being read again, so its old passages are still there.
    matchMock.mockResolvedValue([passage(ID2, COURSE, { file_id: "processing", page_number: 9 }), FOUND[1]])
    const { courses, unreadFiles } = await (await search()).json()
    expect(courses.map((c: { results: { id: string }[] }) => c.results.map((r) => r.id))).toEqual([[ID]])
    // Only the three still waiting: an unreadable or failed file is not "not read yet".
    expect(unreadFiles).toBe(3)
  })

  it("is an answer too when nothing is found", async () => {
    matchMock.mockResolvedValue([])
    const res = await search()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ courses: [], unreadFiles: 0 })
  })

  it("leaves no trace: no audit row, and his words in no log", async () => {
    await search()
    expect(recordAuditMock).not.toHaveBeenCalled()
    expect(logged).toEqual([])
  })
})

describe("what stops a search", () => {
  it.each([
    [null, expect.any(String)],
    [{}, "Type at least 2 letters."],
    [{ words: 12 }, "Type at least 2 letters."],
    [{ words: "  a " }, "Type at least 2 letters."],
    [{ words: "a".repeat(201) }, "Keep it to 200 characters or fewer."],
  ])("400s %j, and searches nothing", async (body, error) => {
    const res = await search(body)
    expect(res.status).toBe(400)
    expect(await errorOf(res)).toEqual(error)
    expect(embedMock).not.toHaveBeenCalled()
  })

  it.each([["ab"], ["a".repeat(200)], [` ${"a".repeat(200)}\n`]])("takes %j", async (words) => {
    expect((await search({ words })).status).toBe(200)
  })

  it("429s the 101st search in 10 minutes of one person, not of another, and lets them search again after", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-19T10:00:00Z"), toFake: ["Date"] })
    const user = { ...ADMIN.user, id: crypto.randomUUID() }
    authMock.mockResolvedValue({ user })
    for (let i = 0; i < 100; i++) expect((await search()).status).toBe(200)
    const res = await search()
    expect(res.status).toBe(429)
    expect(await errorOf(res)).toBe("That is a lot of searches at once. Wait 10 minutes, then search again.")
    expect(embedMock).toHaveBeenCalledTimes(100)
    authMock.mockResolvedValue({ user: { ...ADMIN.user, id: crypto.randomUUID() } })
    expect((await search()).status).toBe(200)
    authMock.mockResolvedValue({ user })
    vi.setSystemTime(new Date("2026-12-19T10:09:59Z"))
    expect((await search()).status).toBe(429)
    vi.setSystemTime(new Date("2026-12-19T10:10:01Z"))
    expect((await search()).status).toBe(200)
  })

  it("does not count his questions, and no search is counted as one", async () => {
    const id = crypto.randomUUID()
    authMock.mockResolvedValue({ user: { ...ADMIN.user, id } })
    for (let i = 0; i < 100; i++) rateLimit(`study-ask:${id}`, 100, 600_000)
    expect((await search()).status).toBe(200)
    expect(rateLimit(`study-search:${id}`, 100, 600_000).remaining).toBe(98)
  })

  it.each([
    ["no file at all", []],
    ["none of them read", [file("f1", COURSE, "uploaded"), file("f2", COURSE, "processing")]],
  ])("409s with %s, and asks for no embedding", async (_what, files) => {
    filesMock.mockResolvedValue(files)
    const res = await search()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe("None of your files have been read yet. Read a course's files first.")
    expect(embedMock).not.toHaveBeenCalled()
  })
})

describe("a failure is never 'nothing found'", () => {
  it("says so when the AI balance is empty", async () => {
    embedMock.mockRejectedValue(Object.assign(new Error(`no credits for ${WORDS}`), { status: 402 }))
    const res = await search()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe("The AI balance is empty. Top it up, then press Try again.")
    expect(logged).toEqual(["[study] a search failed: 402"])
  })

  it.each([
    ["the embedding", embedMock],
    ["the files", filesMock],
    ["the courses", coursesMock],
    ["the search itself", matchMock],
    ["the places", sourcesMock],
  ])("502s in plain words when %s cannot be had, with his words in no log", async (_what, mock) => {
    const cause = new Error(`syntax error in "${WORDS}"`)
    mock.mockRejectedValue(new TypeError(`could not look for ${WORDS}`, { cause }))
    const res = await search()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(FAILED)
    expect(logged).toEqual(["[study] a search failed: TypeError"])
    expect(recordAuditMock).not.toHaveBeenCalled()
  })

  it("has room for the embedding at its slowest", () => {
    expect(maxDuration * 1000).toBeGreaterThanOrEqual(MAX_ATTEMPTS * REQUEST_TIMEOUT_MS + 10_000)
  })
})
