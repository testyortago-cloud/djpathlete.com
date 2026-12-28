import { describe, it, expect } from "vitest"
import type { StudyFileStatus } from "@/lib/db/study-files"
import type { StudyGap } from "@/lib/db/study-questions"
import { foundAreas, placesOf, toAreas, type StudyLibrary } from "@/lib/study/areas"
import { STUDY_BODY_AREAS, type StudyBodyArea } from "@/lib/study/body-areas"
import type { TopicView } from "@/lib/study/topic-view"

/** The areas of `n` passages. */
const of = (n: number, ...areas: StudyBodyArea[]): StudyBodyArea[][] => Array.from({ length: n }, () => areas)
const places = (tags: StudyBodyArea[][], byHand?: StudyBodyArea[]) =>
  placesOf(tags, STUDY_BODY_AREAS, byHand).map((p) => [p.area, p.howMuch])

describe("what a course is about", () => {
  it.each<[string, StudyBodyArea[][], unknown[]]>([
    ["2 of 200 are stray", [...of(2, "knee"), ...of(198, "hip")], [["hip", "Most of it"]]],
    [
      "3 of 200 are not",
      [...of(3, "knee"), ...of(197, "hip")],
      [
        ["knee", "A little"],
        ["hip", "Most of it"],
      ],
    ],
    ["just under a fifth, and fewer than 3", [...of(2, "knee"), ...of(9, "hip")], [["hip", "Most of it"]]],
    [
      "a fifth",
      [...of(2, "knee"), ...of(8, "hip")],
      [
        ["knee", "Part of it"],
        ["hip", "Most of it"],
      ],
    ],
    ["a handout of one page", of(1, "knee"), [["knee", "Most of it"]]],
    [
      "just under half",
      [...of(49, "knee"), ...of(51, "hip")],
      [
        ["knee", "Part of it"],
        ["hip", "Most of it"],
      ],
    ],
    [
      "half each",
      [...of(50, "knee"), ...of(50, "hip")],
      [
        ["knee", "Most of it"],
        ["hip", "Most of it"],
      ],
    ],
    [
      "just under a fifth of a big one",
      [...of(19, "knee"), ...of(81, "hip")],
      [
        ["knee", "A little"],
        ["hip", "Most of it"],
      ],
    ],
    [
      "a passage about two areas counts for both",
      of(4, "knee", "hip"),
      [
        ["knee", "Most of it"],
        ["hip", "Most of it"],
      ],
    ],
  ])("%s", (_name, tags, expected) => {
    expect(places(tags)).toEqual(expected)
  })

  it("is also where he tagged it, and says when only that is why", () => {
    expect(places(of(10, "hip"), ["knee", "hip"])).toEqual([
      ["knee", "Tagged by you"],
      ["hip", "Most of it"],
    ])
    // One stray passage does not make it his course's subject either.
    expect(places([...of(1, "knee"), ...of(199, "hip")], ["knee"])[0]).toEqual(["knee", "Tagged by you"])
  })

  it.each<[string, StudyBodyArea[][], unknown[]]>([
    [
      "half without an area",
      [...of(5), ...of(5, "hip")],
      [
        ["hip", "Most of it"],
        [null, "Most of it"],
      ],
    ],
    ["just under half", [...of(49), ...of(51, "hip")], [["hip", "Most of it"]]],
    ["a title page", [...of(1), ...of(20, "hip")], [["hip", "Most of it"]]],
    ["nothing with an area", of(5), [[null, "Most of it"]]],
    [
      "a little of everything and enough of nothing",
      [...of(2, "knee"), ...of(2, "hip"), ...of(2, "back"), ...of(2, "neck"), ...of(2, "elbow"), ...of(2, "ankle")],
      [[null, "Most of it"]],
    ],
  ])("is General: %s", (_name, tags, expected) => {
    expect(places(tags)).toEqual(expected)
  })

  it("is General too when half has no area and the rest is only his tag", () => {
    expect(places(of(5), ["knee"])).toEqual([
      ["knee", "Tagged by you"],
      [null, "Most of it"],
    ])
  })

  it("that has not been read is General, or where he tagged it", () => {
    expect(places([])).toEqual([[null, "Not read yet"]])
    expect(places([], ["knee", "neck"])).toEqual([
      ["knee", "Not read yet"],
      ["neck", "Not read yet"],
    ])
  })
})

it("names only the areas its files are about, never his own tag or General", () => {
  const found = (tags: StudyBodyArea[][]) => foundAreas(tags, STUDY_BODY_AREAS)
  expect(found([...of(6), ...of(3, "shoulder"), ...of(1, "knee"), ...of(3, "neck")])).toEqual(["shoulder", "neck"])
  expect(found(of(5))).toEqual([])
  expect(found([])).toEqual([])
})

const CALF = { code: "own-0a1b2c3d", label: "Calf and shin" } as const

it("finds an area of his own like any other, and never one that is not in the list any more", () => {
  const tags = [...of(3, "ankle", CALF.code), ...of(20, "hip")]
  expect(foundAreas(tags, [...STUDY_BODY_AREAS, CALF])).toEqual(["ankle", "hip", CALF.code])
  expect(foundAreas(tags, STUDY_BODY_AREAS)).toEqual(["ankle", "hip"])
})

const course = (id: string, body_areas: StudyBodyArea[] = []) => ({
  id,
  title: `Course ${id}`,
  source: null,
  body_areas,
})
const file = (id: string, course_id: string, module_id: string | null = null, status: StudyFileStatus = "ready") => ({
  id,
  course_id,
  module_id,
  kind: "pdf" as const,
  status,
})
const read = (file_id: string, tags: StudyBodyArea[][]) => tags.map((body_areas) => ({ file_id, body_areas }))
const topic = (id: string, area: StudyBodyArea | null) => ({ id, title: id, area }) as TopicView
const gap = (id: string, question: string, gap_status: StudyGap["gap_status"] = "open"): StudyGap => ({
  id,
  question,
  gap_status,
  times_asked: 1,
  created_at: "2026-12-17T10:00:00+00:00",
  last_asked_at: "2026-12-18T10:00:00+00:00",
  topic_id: null,
})
const library = (over: Partial<StudyLibrary>): StudyLibrary => ({
  areas: STUDY_BODY_AREAS,
  courses: [],
  modules: [],
  files: [],
  passages: [],
  topics: [],
  gaps: [],
  ...over,
})
const at = (area: StudyBodyArea | null, over: Partial<StudyLibrary>) =>
  toAreas(library(over)).find((a) => a.area === area)!

describe("toAreas", () => {
  it("has the 8 areas in their order, then General, also with nothing in them", () => {
    const areas = toAreas(library({}))
    expect(areas.map((a) => a.area)).toEqual([
      "knee",
      "ankle",
      "hamstring",
      "hip",
      "back",
      "shoulder",
      "elbow",
      "neck",
      null,
    ])
    for (const { area: _area, label: _label, ...lists } of areas) {
      expect(lists).toEqual({ courses: [], modules: [], topics: [], gaps: [], toStudy: 0 })
    }
  })

  it("has his own areas after the 8 and before General, each with its name and what is in it", () => {
    const areas = toAreas(
      library({
        areas: [...STUDY_BODY_AREAS, CALF],
        courses: [course("c1"), course("c2", [CALF.code])],
        files: [file("f1", "c1")],
        passages: read("f1", of(4, CALF.code)),
        gaps: [gap("1", "What helps a tight calf?")],
      }),
    )
    expect(areas.slice(-2).map((a) => [a.area, a.label])).toEqual([
      [CALF.code, "Calf and shin"],
      [null, "General"],
    ])
    expect(areas.at(-2)!.courses.map((c) => [c.id, c.howMuch])).toEqual([
      ["c1", "Most of it"],
      ["c2", "Not read yet"],
    ])
    expect(areas.at(-2)!.gaps).toHaveLength(1)
  })

  it("puts the course that is most about an area first, and one that is only tagged last", () => {
    const { courses } = at("knee", {
      courses: [course("tagged", ["knee"]), course("part"), course("most"), course("none")],
      files: ["tagged", "part", "most", "none"].map((id) => file(`f-${id}`, id)),
      passages: [
        ...read("f-tagged", of(10, "hip")),
        ...read("f-part", [...of(3, "knee"), ...of(7, "hip")]),
        ...read("f-most", of(4, "knee")),
        ...read("f-none", of(4, "hip")),
      ],
    })
    expect(courses.map((c) => [c.id, c.howMuch])).toEqual([
      ["most", "Most of it"],
      ["part", "Part of it"],
      ["tagged", "Tagged by you"],
    ])
  })

  it("counts all the files of a course together, and gives it its status", () => {
    const { courses } = at("knee", {
      courses: [course("c1")],
      files: [file("f1", "c1"), file("f2", "c1"), file("f3", "c1", null, "uploaded")],
      passages: [...read("f1", of(2, "knee")), ...read("f2", [...of(1, "knee"), ...of(50, "hip")])],
    })
    expect(courses).toMatchObject([{ id: "c1", howMuch: "A little", status: { label: "Waiting to be read" } }])
  })

  it("judges a module by its own files only, and never by the tag on its course", () => {
    const own = {
      courses: [course("c1", ["neck"])],
      modules: [
        { id: "m1", course_id: "c1", title: "Week 1" },
        { id: "m2", course_id: "c1", title: "Week 2" },
        { id: "m3", course_id: "c1", title: "Empty" },
      ],
      files: [file("f1", "c1", "m1"), file("f2", "c1", "m2"), file("loose", "c1")],
      passages: [...read("f1", of(2, "knee")), ...read("f2", of(40, "hip")), ...read("loose", of(40, "shoulder"))],
    }
    const modules = (area: StudyBodyArea | null) => at(area, own).modules.map((m) => [m.title, m.course, m.howMuch])
    expect(modules("knee")).toEqual([["Week 1", "Course c1", "Most of it"]])
    expect(at("knee", own).courses).toEqual([]) // 2 of its 82 passages
    expect(modules("hip")).toEqual([["Week 2", "Course c1", "Most of it"]])
    expect(modules("shoulder")).toEqual([])
    expect(modules("neck")).toEqual([])
    expect(modules(null)).toEqual([["Empty", "Course c1", "Not read yet"]])
  })

  it("has a topic in its area only, and one without in General", () => {
    const topics = [topic("a", "knee"), topic("b", null), topic("c", "hip")]
    expect(at("knee", { topics }).topics.map((t) => t.id)).toEqual(["a"])
    expect(at(null, { topics }).topics.map((t) => t.id)).toEqual(["b"])
  })

  it("lists the open gaps and the ones a post was started from, counts only the open ones, and leaves out the dismissed", () => {
    const gaps = [
      gap("1", "Is the knee stable?"),
      gap("2", "Does the knee swell?", "drafted"),
      gap("3", "Is the knee warm?", "dismissed"),
      gap("4", "Does the hip hurt the knee?"),
      gap("5", "Is sleep important?"),
      gap("6", "Is rest important?", "dismissed"),
    ]
    const lists = (area: StudyBodyArea | null) => {
      const a = at(area, { gaps })
      return [a.gaps.map((g) => g.id), a.toStudy]
    }
    expect(lists("knee")).toEqual([["1", "2", "4"], 2])
    expect(lists("hip")).toEqual([["4"], 1])
    expect(lists(null)).toEqual([["5"], 1])
  })

  it("has the gap a topic's page left in that topic's area, whatever its words say", () => {
    const topics = [topic("t1", "shoulder"), topic("t2", null)]
    const gaps = [
      { ...gap("1", "Serratus anterior: when should I refer someone on?"), topic_id: "t1" },
      { ...gap("2", "Knee sleeves: when should I refer someone on?"), topic_id: "t2" },
    ]
    const ids = (area: StudyBodyArea | null) => at(area, { topics, gaps }).gaps.map((g) => g.id)
    expect([ids("shoulder"), ids("knee"), ids(null)]).toEqual([["1"], [], ["2"]])
  })
})
