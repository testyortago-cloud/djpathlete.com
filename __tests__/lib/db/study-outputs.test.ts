// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { createStudyRecorder, expectAllScoped, firstArg, hasOp, type RecordedQuery } from "../../helpers/study-recorder"

type Row = Record<string, unknown>
const BIZ = "11111111-1111-1111-1111-111111111111"
const COURSE = "00000000-0000-0000-0000-0000000000c1"

let rows: Row[] = []
let chunks: Row[] = []
let files: Row[] = []

/** Postgres's @> for jsonb: every part of `part` is somewhere in `whole`. */
const contains = (whole: unknown, part: unknown): boolean =>
  Array.isArray(part)
    ? Array.isArray(whole) && part.every((p) => whole.some((w) => contains(w, p)))
    : part && typeof part === "object"
      ? Object.entries(part).every(([k, v]) => contains((whole as Row | null)?.[k], v))
      : whole === part

/**
 * study_outputs as Postgres would treat it: an update moves the rows its filters match, and (course, kind) and (topic)
 * are unique, where a row with no course, or no topic, clashes with none.
 */
function respond(q: RecordedQuery) {
  const keep = (r: Row) =>
    q.ops.every(([m, [col, v]]) =>
      m === "eq"
        ? r[col as string] === v
        : m === "in"
          ? (v as unknown[]).includes(r[col as string])
          : m === "not"
            ? r[col as string] !== null
            : m === "contains"
              ? contains(r[col as string], v)
              : true,
    )
  if (q.table === "study_chunks") {
    // Only the columns asked for, so one that is read but not asked for is missing here too.
    const asked = String(firstArg(q, "select")).split(", ")
    const only = (r: Row) => Object.fromEntries(Object.entries(r).filter(([col]) => asked.includes(col)))
    return { data: chunks.filter(keep).map(only), error: null }
  }
  if (q.table === "study_files") return { data: files.filter(keep), error: null }
  const inserted = firstArg(q, "insert") as Row | undefined
  if (inserted) {
    const clashes = (r: Row) =>
      (r.course_id && r.course_id === inserted.course_id && r.kind === inserted.kind) ||
      (r.topic_id && r.topic_id === inserted.topic_id)
    if (rows.some(clashes)) {
      return { data: null, error: { code: "23505", message: "duplicate key" } }
    }
    rows.push({ id: `out-${rows.length + 1}`, ...inserted })
    return { data: rows.at(-1), error: null }
  }
  const hit = rows.filter(keep)
  for (const r of hit) Object.assign(r, firstArg(q, "update") ?? {})
  return { data: hasOp(q, "maybeSingle") ? (hit[0] ?? null) : hit, error: null }
}
let rec = createStudyRecorder(respond)
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => rec.client }))

import {
  claimStudyOutput,
  failStudyOutput,
  getStudyOutput,
  getStudyOutputContent,
  getStudyTopicOutput,
  listStudyTopicPages,
  listTopicIdsFromCourse,
  resolveStudySources,
  setStudyTopicCheck,
} from "@/lib/db/study-outputs"

const claim = (mode: "new" | "resume" = "new") =>
  claimStudyOutput(BIZ, { courseId: COURSE, kind: "overview", mode, userId: "u1" })
const row = (extra: Row = {}): Row => ({
  id: "out-1",
  business_id: BIZ,
  course_id: COURSE,
  kind: "overview",
  status: "failed",
  run_token: "old",
  content: { finished: true },
  draft: { half: true },
  error: "Why.",
  cost_usd: 0.02,
  dropped_lines: 3,
  ...extra,
})

beforeEach(() => {
  rows = []
  chunks = []
  files = []
  rec = createStudyRecorder(respond)
})

describe("claimStudyOutput", () => {
  it("makes the first row, queued under a new key", async () => {
    const run = await claim()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: run!.id,
      business_id: BIZ,
      course_id: COURSE,
      kind: "overview",
      status: "queued",
      run_token: run!.runToken,
      created_by: "u1",
    })
    expectAllScoped(rec.queries, BIZ)
  })

  it.each([
    ["a first run", []],
    ["a failed one", [row()]],
    ["a finished one", [row({ status: "ready" })]],
  ])("two claims at once on %s: only one wins", async (_name, start) => {
    rows = start
    const runs = await Promise.all([claim(), claim()])
    expect(runs.filter(Boolean)).toHaveLength(1)
    expect(rows).toHaveLength(1)
    expect(rows[0].run_token).toBe(runs.find(Boolean)!.runToken)
  })

  it.each(["queued", "generating"])("answers null while one is %s, and leaves it alone", async (status) => {
    rows = [row({ status })]
    expect(await claim()).toBeNull()
    expect(rows).toEqual([row({ status })])
  })

  it("resume keeps the draft and the cost; new clears both; neither touches the finished overview", async () => {
    rows = [row()]
    await claim("resume")
    expect(rows[0]).toMatchObject({ draft: { half: true }, cost_usd: 0.02, error: null, content: { finished: true } })
    rows = [row()]
    await claim("new")
    expect(rows[0]).toMatchObject({ draft: null, cost_usd: 0, dropped_lines: 0, error: null })
    expect(rows[0].content).toEqual({ finished: true })
  })

  it.each([
    ["ready", row({ status: "ready", draft: null })],
    ["ready, with a draft left on it", row({ status: "ready" })],
    ["queued", row({ status: "queued" })],
    ["generating", row({ status: "generating" })],
    ["failed, with no draft", row({ draft: null })],
  ])("resume refuses a row that is %s, and leaves it alone", async (_name, start) => {
    rows = [{ ...start }]
    expect(await claim("resume")).toBeNull()
    expect(rows).toEqual([start])
  })

  it("resume never makes a first row, and two at once start one run", async () => {
    expect(await claim("resume")).toBeNull()
    expect(rows).toEqual([])
    rows = [row()]
    expect((await Promise.all([claim("resume"), claim("resume")])).filter(Boolean)).toHaveLength(1)
    expectAllScoped(rec.queries, BIZ)
  })

  it("never takes over another business's row", async () => {
    rows = [row({ business_id: "biz-2" })]
    expect(await claim()).toBeNull()
    expect(rows[0]).toEqual(row({ business_id: "biz-2" }))
  })
})

it("getStudyOutput reads one course's row, scoped by business", async () => {
  rows = [row()]
  expect(await getStudyOutput(BIZ, COURSE, "overview")).toMatchObject({ id: "out-1" })
  expect(await getStudyOutput("biz-2", COURSE, "overview")).toBeNull()
  expect(hasOp(rec.queries[0], "eq", "business_id", BIZ)).toBe(true)
})

it("getStudyOutputContent reads the finished write-up by the row's id, and only of its business", async () => {
  rows = [row(), row({ id: "out-2", kind: "report", content: null })]
  expect((await getStudyOutputContent(BIZ, "out-1"))?.content).toEqual({ finished: true })
  expect((await getStudyOutputContent(BIZ, "out-2"))?.content).toBeNull()
  expect(await getStudyOutputContent("biz-2", "out-1")).toBeNull()
  expect(rec.queries.map((q) => firstArg(q, "select"))).toEqual(["content", "content", "content"])
})

it("an overview and a report of one course are two rows, and starting or failing one leaves the other alone", async () => {
  rows = [row({ status: "generating" })]
  const report = { courseId: COURSE, kind: "report", userId: "u1" } as const
  const run = await claimStudyOutput(BIZ, { ...report, mode: "new" })
  expect(rows.map((r) => [r.kind, r.status])).toEqual([
    ["overview", "generating"],
    ["report", "queued"],
  ])
  await failStudyOutput(BIZ, run!.id, run!.runToken, "Reason.")
  expect(await claimStudyOutput(BIZ, { ...report, mode: "new" })).not.toBeNull()
  expect(rows[0]).toEqual(row({ status: "generating" }))
  expect(await getStudyOutput(BIZ, COURSE, "report")).toMatchObject({ kind: "report", status: "queued" })
})

describe("a topic's page", () => {
  const page = (topicId: string, mode: "new" | "resume" = "new") =>
    claimStudyOutput(BIZ, { kind: "topic", topicId, mode, userId: "u1" })

  it("is a row for the topic and no course, one a topic, and two starts at once make one run", async () => {
    const runs = await Promise.all([page("t1"), page("t1"), page("t2")])
    expect(runs.map(Boolean).filter(Boolean)).toHaveLength(2)
    expect(rows.map((r) => [r.kind, r.topic_id, "course_id" in r])).toEqual([
      ["topic", "t1", false],
      ["topic", "t2", false],
    ])
    expectAllScoped(rec.queries, BIZ)
  })

  it("starting one again, or carrying it on, moves only its own row", async () => {
    const topic = (id: string, extra: Row = {}) => ({ ...row(extra), id, kind: "topic", course_id: null, topic_id: id })
    const others = [row(), topic("t2")]
    rows = [...others.map((r) => ({ ...r })), topic("t1")]
    expect(await page("t1", "resume")).not.toBeNull()
    expect(rows[2]).toMatchObject({ status: "queued", draft: { half: true }, cost_usd: 0.02 })
    rows[2].status = "ready"
    expect(await page("t1")).toMatchObject({ id: "t1" })
    expect(rows[2]).toMatchObject({ status: "queued", draft: null, cost_usd: 0, content: { finished: true } })
    expect(rows.slice(0, 2)).toEqual(others)
  })

  it("is read by its topic and business, and never as a course's", async () => {
    rows = [{ ...row(), kind: "topic", course_id: null, topic_id: "t1" }]
    expect(await getStudyTopicOutput(BIZ, "t1")).toMatchObject({ id: "out-1" })
    expect(await getStudyTopicOutput("biz-2", "t1")).toBeNull()
    expect(await getStudyOutput(BIZ, COURSE, "overview")).toBeNull()
  })
})

describe("the mark on a topic's page", () => {
  const MADE = "2026-12-18T10:00:00.123+00:00"
  const page = (extra: Row = {}) => ({
    ...row({ generated_at: MADE, checked_at: null, checked_by: null, ...extra }),
    kind: "topic",
    course_id: null,
    topic_id: "t1",
  })

  it.each(["ready", "failed"])("is put on and taken off the text it names, while %s", async (status) => {
    rows = [page({ status })]
    expect(await setStudyTopicCheck(BIZ, "t1", MADE, "u1")).toBe(true)
    expect(rows[0]).toEqual(page({ status, checked_at: expect.any(String), checked_by: "u1" }))
    expect(await setStudyTopicCheck(BIZ, "t1", MADE, null)).toBe(true)
    expect(rows[0]).toEqual(page({ status }))
    expectAllScoped(rec.queries, BIZ)
  })

  it("touches nothing when the page was made again since, has no text, or is another business's or topic's", async () => {
    const others = [page({ generated_at: "2026-12-18T11:00:00+00:00" }), page({ generated_at: null })]
    for (const other of [...others, { ...page(), business_id: "biz-2" }, { ...page(), topic_id: "t2" }]) {
      rows = [{ ...other }]
      expect(await setStudyTopicCheck(BIZ, "t1", MADE, "u1")).toBe(false)
      expect(rows).toEqual([other])
    }
  })

  // Any write moves updated_at, and the reaper goes by that: a dead run would look alive.
  it.each(["queued", "generating"])("is refused while %s, and the row is not written", async (status) => {
    rows = [page({ status }), page({ status, checked_at: MADE, checked_by: "u1" })]
    const before = structuredClone(rows)
    for (const who of ["u2", null]) expect(await setStudyTopicCheck(BIZ, "t1", MADE, who)).toBe(false)
    expect(rows).toEqual(before)
  })

  it("two people on the same text: both are told it is marked, and the later one's name stands", async () => {
    rows = [page()]
    expect(await Promise.all(["u1", "u2"].map((u) => setStudyTopicCheck(BIZ, "t1", MADE, u)))).toEqual([true, true])
    expect(rows[0]).toMatchObject({ checked_by: "u2" })
  })

  it("starting a remake leaves it on", async () => {
    rows = [page({ status: "ready", checked_at: MADE, checked_by: "u1" })]
    await claimStudyOutput(BIZ, { kind: "topic", topicId: "t1", mode: "new", userId: "u2" })
    expect(rows[0]).toMatchObject({ status: "queued", checked_at: MADE, checked_by: "u1" })
  })
})

it("listStudyTopicPages reads the business's topic pages, past 1,000", async () => {
  rec = createStudyRecorder((q) => ({
    data: Array(hasOp(q, "range", 0, 999) ? 1000 : 3).fill({}),
    error: null,
  }))
  expect(await listStudyTopicPages(BIZ)).toHaveLength(1003)
  expect(rec.queries.every((q) => hasOp(q, "eq", "kind", "topic"))).toBe(true)
  expectAllScoped(rec.queries, BIZ)
})

it("listTopicIdsFromCourse finds the pages with a line from the course", async () => {
  const page = (topic_id: string, courses: string[] | null, business_id = BIZ) => ({
    business_id,
    topic_id,
    kind: "topic",
    content: courses && { courses: courses.map((course_id) => ({ course_id, title: "x" })) },
  })
  rows = [page("a", ["c9", COURSE]), page("b", ["c9"]), page("c", null), page("d", [COURSE], "biz-2")]
  expect(await listTopicIdsFromCourse(BIZ, COURSE)).toEqual(["a"])
})

it("failStudyOutput fails only the run it was given, and only while it is still waiting", async () => {
  rows = [row({ status: "queued", error: null })]
  await failStudyOutput(BIZ, "out-1", "another", "Reason.")
  expect(rows[0].status).toBe("queued")
  await failStudyOutput(BIZ, "out-1", "old", "Reason.")
  expect(rows[0]).toMatchObject({ status: "failed", error: "Reason." })
  expectAllScoped(rec.queries, BIZ)
})

describe("resolveStudySources", () => {
  it("answers file, page and second, 100 ids at a time, and leaves out what is gone or not ours", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `p${i}`)
    chunks = ids.slice(0, 249).map((id, i) => ({
      id,
      business_id: BIZ,
      course_id: COURSE,
      file_id: i % 2 ? "f1" : "f2",
      page_number: i % 2 ? i : null,
      start_seconds: i % 2 ? null : 250.5,
      end_seconds: i % 2 ? null : 338.25,
      snapshot_path: i % 2 ? `study/secret/${i}.webp` : null,
    }))
    chunks.push({
      id: "theirs",
      business_id: "biz-2",
      file_id: "f1",
      page_number: 1,
      start_seconds: null,
      snapshot_path: null,
    })
    files = [
      { id: "f1", business_id: BIZ, original_name: "a.pdf", kind: "pdf" },
      { id: "f2", business_id: BIZ, original_name: "Lesson 2", kind: "loom" },
    ]
    const out = await resolveStudySources(BIZ, [...ids, "p1", "theirs"])
    expect(out.size).toBe(249)
    expect(out.get("p1")).toEqual({
      courseId: COURSE,
      fileId: "f1",
      fileName: "a.pdf",
      page: 1,
      seconds: null,
      until: null,
      pictureOf: "p1",
    })
    expect(out.get("p2")).toEqual({
      courseId: COURSE,
      fileId: "f2",
      fileName: "Lesson 2",
      page: null,
      seconds: 250.5,
      until: 338.25,
      pictureOf: null,
    })
    expect(out.has("p249")).toBe(false)
    expect(out.has("theirs")).toBe(false)
    expect(JSON.stringify([...out])).not.toContain("secret")
    const asked = rec.queries
      .filter((q) => q.table === "study_chunks")
      .map((q) => (q.ops.find(([m]) => m === "in")![1][1] as string[]).length)
    expect(asked).toEqual([100, 100, 51])
    expectAllScoped(rec.queries, BIZ)
  })

  it("a picture has no page number, a PDF keeps its own", async () => {
    chunks = ["photo", "doc"].map((f) => ({
      id: `p-${f}`,
      business_id: BIZ,
      file_id: f,
      page_number: 1,
      start_seconds: null,
      snapshot_path: null,
    }))
    files = [
      { id: "photo", business_id: BIZ, original_name: "photo.jpg", kind: "image" },
      { id: "doc", business_id: BIZ, original_name: "a.pdf", kind: "pdf" },
    ]
    const out = await resolveStudySources(BIZ, ["p-photo", "p-doc"])
    expect(out.get("p-photo")!.page).toBeNull()
    expect(out.get("p-doc")!.page).toBe(1)
  })

  it("every passage of one page names the same one for its picture, whatever order the database answers in", async () => {
    const passage = (id: string, path: string | null) => ({
      id,
      business_id: BIZ,
      file_id: "f1",
      page_number: 4,
      start_seconds: null,
      snapshot_path: path,
    })
    files = [{ id: "f1", business_id: BIZ, original_name: "a.pdf", kind: "pdf" }]
    const all = [passage("p2", "page-4"), passage("p1", "page-4"), passage("p3", "page-5"), passage("p4", null)]
    for (const answer of [all, [...all].reverse()]) {
      chunks = answer
      const out = await resolveStudySources(BIZ, ["p1", "p2", "p3", "p4"])
      expect(["p1", "p2", "p3", "p4"].map((id) => out.get(id)!.pictureOf)).toEqual(["p1", "p1", "p3", null])
    }
  })

  it("asks nothing when nothing is cited", async () => {
    expect((await resolveStudySources(BIZ, [])).size).toBe(0)
    expect(rec.queries).toHaveLength(0)
  })
})
