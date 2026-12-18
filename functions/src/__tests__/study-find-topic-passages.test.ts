import { describe, it, expect, vi, beforeEach } from "vitest"

const embedMock = vi.fn()
vi.mock("../ai/embeddings.js", () => ({ embedTexts: (texts: string[]) => embedMock(texts) }))

import {
  choosePassages,
  findTopicPassages,
  loadTopicCourses,
  titleShare,
  topicSourceHash,
  type Hit,
} from "../study/find-topic-passages.js"
import { sourceHash } from "../study/run-write-up.js"
import { BIZ, fakeDb, type Row } from "./study-write-up-fakes.js"

/** Hits named `<name>0`, `<name>1`, …, scored by rank as the search does. */
const hits = (name: string, n: number): Hit[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${name}${i}`, score: 1 / (61 + i) }))
const countOf = (chosen: Set<string>, name: string) => [...chosen].filter((id) => id.startsWith(name)).length

it("shares the title search out: 20 a course at most, 6 at least", () => {
  expect([1, 3, 4, 5, 10, 40].map(titleShare)).toEqual([20, 20, 15, 12, 6, 6])
})

describe("choosePassages", () => {
  it("takes a course's share by title and 5 from each other search, each passage once", () => {
    const chosen = choosePassages([[hits("t", 30), hits("h", 30), [...hits("t", 4), ...hits("r", 30)]]])
    expect([countOf(chosen, "t"), countOf(chosen, "h"), countOf(chosen, "r")]).toEqual([20, 5, 1])
  })

  it("five courses where one is huge: the small ones keep everything they have", () => {
    const small = ["a", "b", "c", "d"].map((n) => [hits(n, 4), hits(n, 4), hits(n, 4)])
    const chosen = choosePassages([[hits("huge", 80), hits("hugeh", 80), hits("huger", 80)], ...small])
    for (const n of ["a", "b", "c", "d"]) expect(countOf(chosen, n), n).toBe(4)
    expect(countOf(chosen, "huge")).toBe(12 + 5 + 5)
  })

  it("over 80 in all, keeps the best scored, and always a course's best 3", () => {
    const weak = hits("weak", 9).map((h) => ({ ...h, score: h.score / 100 }))
    const strong = Array.from({ length: 9 }, (_, i) => [hits(`s${i}-`, 9), hits(`s${i}h`, 9), hits(`s${i}r`, 9)])
    const chosen = choosePassages([[weak, [], []], ...strong])
    expect(chosen.size).toBe(80)
    expect([...chosen].filter((id) => id.startsWith("weak"))).toEqual(["weak0", "weak1", "weak2"])
  })

  it("with more courses than 80 passages can hold 3 of, the best 3 of each still win", () => {
    const chosen = choosePassages(Array.from({ length: 30 }, (_, i) => [hits(`c${i}-`, 9), [], []]))
    expect(chosen.size).toBe(90)
  })

  it("a course no bigger than its share gives everything, even what the search did not find", () => {
    const all = ["a0", "a1", "a2", "a3", "a4"]
    const big = Array.from({ length: 4 }, (_, i) => [hits(`b${i}-`, 12), hits(`b${i}h`, 5), hits(`b${i}r`, 5)])
    // 5 and 4 times 22 are over 80, so the weakest go: never the small course's.
    const chosen = choosePassages([[[], [], []], ...big], [all])
    expect(chosen.size).toBe(80)
    expect([...chosen].slice(0, 5)).toEqual(all)
  })

  it("too many small courses for that: the best 3 of each, the found ones first", () => {
    const ids = (i: number) => Array.from({ length: 6 }, (_, n) => `c${i}-${n}`)
    const found = Array.from({ length: 20 }, (_, i) => [[{ id: `c${i}-5`, score: 1 }], [], []])
    const chosen = choosePassages(
      found,
      found.map((_, i) => ids(i)),
    )
    expect(chosen.size).toBe(80)
    for (let i = 0; i < 20; i++) for (const n of [5, 0, 1]) expect(chosen).toContain(`c${i}-${n}`)
  })

  it("a course where the search found nothing is no trouble", () => {
    expect(choosePassages([[[], [], []]]).size).toBe(0)
  })
})

describe("the courses and their search", () => {
  const passage = (course_id: string, n: number, extra: Row = {}): Row => ({
    id: `${course_id}-${n}`,
    business_id: BIZ,
    course_id,
    file_id: `f-${course_id}`,
    position: n,
    text: `Passage ${n} of ${course_id}.`,
    ...extra,
  })
  const file = (course_id: string, extra: Row = {}): Row => ({
    id: `f-${course_id}`,
    business_id: BIZ,
    course_id,
    original_name: `${course_id}.pdf`,
    kind: "pdf",
    module_id: null,
    lesson_id: null,
    status: "ready",
    created_at: "2026-01-01",
    ...extra,
  })
  const tables = () => ({
    study_courses: [
      { id: "c1", business_id: BIZ, title: "One", created_at: "2" },
      { id: "c2", business_id: BIZ, title: "Two", created_at: "1" },
      { id: "unread", business_id: BIZ, title: "Unread", created_at: "3" },
      { id: "theirs", business_id: "biz-2", title: "Theirs", created_at: "0" },
    ] as Row[],
    study_files: [
      file("c1"),
      file("c2"),
      file("unread", { status: "processing" }),
      file("c1", { id: "again", status: "processing" }),
      file("theirs", { business_id: "biz-2" }),
    ],
    study_chunks: [
      passage("c1", 1),
      passage("c1", 0),
      passage("c1", 7, { file_id: "again" }),
      passage("c2", 0),
      passage("unread", 0),
      passage("theirs", 0, { business_id: "biz-2" }),
      // Must not exist, and must not get through if it does: another business's passage under this one's course.
      passage("c1", 9, { business_id: "biz-2" }),
    ],
  })
  beforeEach(() => void embedMock.mockImplementation(async (texts: string[]) => texts.map((_, i) => [i])))

  it("loads the business's read courses, oldest first, without a file that is being read again", async () => {
    const { client, queries } = fakeDb(tables())
    const courses = await loadTopicCourses(client, BIZ)
    expect(courses.map((c) => [c.id, c.title, c.passages.map((p) => p.id)])).toEqual([
      ["c2", "Two", ["c2-0"]],
      ["c1", "One", ["c1-0", "c1-1"]],
    ])
    expect(courses[1].source_hash).toBe(sourceHash(["c1-0", "c1-1"]))
    expect(queries.every((q) => q.eq.business_id === BIZ)).toBe(true)
  })

  it("searches each course by itself, three times, and never answers a passage that is not ready", async () => {
    const { client, searches } = fakeDb(tables())
    const courses = await loadTopicCourses(client, BIZ)
    const found = await findTopicPassages(client, BIZ, 'Rotator cuff - tears or "strains"', courses)
    expect([...found].sort()).toEqual(["c1-0", "c1-1", "c2-0"])
    expect(searches.map((s) => s.p_course_ids)).toEqual([["c2"], ["c2"], ["c2"], ["c1"], ["c1"], ["c1"]])
    expect(searches.every((s) => s.name === "match_study_chunks")).toBe(true)
    expect(searches[0]).toMatchObject({ p_business_id: BIZ, p_embedding: "[0]" })

    const [title, hands, refer] = embedMock.mock.calls[0][0]
    expect(title).toBe('Rotator cuff - tears or "strains"')
    for (const word of ["massage", "trigger point release", "stretch", "mobilisation", "exercise"]) {
      expect(hands).toContain(word)
    }
    for (const word of ["red flags", "refer", "doctor", "scan", "emergency"]) expect(refer).toContain(word)
    // Nothing of the title may read as a search command, and one extra word beside the title is enough.
    const words = searches[0].p_query.trim().split(/\s+/).join(" ")
    expect(words).toBe("Rotator cuff tears strains")
    expect(searches[1].p_query.split(" or ")).toHaveLength(5)
  })

  it("uses all of a small course when the index finds none of it, and only what was found of a big one", async () => {
    const all = tables()
    all.study_chunks = Array.from({ length: 21 }, (_, n) => passage("c1", n)).concat(passage("c2", 0), passage("c2", 1))
    const { client } = fakeDb(all)
    const courses = await loadTopicCourses(client, BIZ)
    client.rpc = (async () => ({ data: [], error: null })) as never
    expect([...(await findTopicPassages(client, BIZ, "Rotator cuff", courses))]).toEqual(["c2-0", "c2-1"])
  })

  it("one hash for the courses in any order, another when one of them changes", () => {
    const [a, b] = ["a", "b"].map((id) => ({ id, source_hash: `h-${id}` }))
    expect(topicSourceHash([a, b])).toBe(topicSourceHash([b, a]))
    expect(topicSourceHash([a, { ...b, source_hash: "new" }])).not.toBe(topicSourceHash([a, b]))
    expect(topicSourceHash([a])).not.toBe(topicSourceHash([a, b]))
  })
})
