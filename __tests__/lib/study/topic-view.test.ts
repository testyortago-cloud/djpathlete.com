import { describe, it, expect } from "vitest"
import type { StudyTopicPage } from "@/lib/db/study-outputs"
import type { StudyTopic } from "@/lib/db/study-topics"
import { STUDY_BODY_AREAS, type BodyArea } from "@/lib/study/body-areas"
import type { TopicLibrary } from "@/lib/study/topic-page"
import { coursesLine, topicsOfCourse, toTopicViews as viewsOf } from "@/lib/study/topic-view"

const toTopicViews = (
  topics: StudyTopic[],
  courses: { id: string; title: string }[],
  pages: StudyTopicPage[],
  library: TopicLibrary | null,
  own: BodyArea[] = [],
) => viewsOf(topics, courses, pages, library, [...STUDY_BODY_AREAS, ...own])

const topic = (title: string, over: Partial<StudyTopic> = {}) =>
  ({ id: title, title, body_area: null, status: "suggested", course_ids: ["c1"], ...over }) as StudyTopic
const courses = [
  { id: "c1", title: "Shoulder rehab" },
  { id: "c2", title: "Hip rehab" },
]

describe("toTopicViews", () => {
  // Not kept ones first: pressing Keep then moved the row up, and a quick second press was on another topic.
  it("goes by body area in the fixed order, General last, then by name, kept or not; never a removed one", () => {
    const views = toTopicViews(
      [
        topic("Z general"),
        topic("b neck", { body_area: "neck" }),
        topic("A neck", { body_area: "neck" }),
        topic("z knee", { body_area: "knee", status: "kept" }),
        topic("a knee", { body_area: "knee" }),
        topic("Removed", { body_area: "knee", status: "dismissed" }),
      ],
      courses,
      [],
      { passages: [], files: [] },
    )
    expect(views.map((v) => [v.title, v.area, v.kept])).toEqual([
      ["a knee", "knee", false],
      ["z knee", "knee", true],
      ["A neck", "neck", false],
      ["b neck", "neck", false],
      ["Z general", null, false],
    ])
  })

  it("has his own areas before General, and a topic of one that is gone in General", () => {
    const own = { code: "own-0a1b2c3d", label: "Calf" } as const
    const topics = [
      topic("general"),
      topic("calf", { body_area: "own-0a1b2c3d" }),
      topic("gone", { body_area: "own-99999999" }),
      topic("neck", { body_area: "neck" }),
    ]
    expect(toTopicViews(topics, courses, [], null, [own]).map((v) => [v.title, v.area])).toEqual([
      ["neck", "neck"],
      ["calf", "own-0a1b2c3d"],
      ["general", null],
      ["gone", null],
    ])
  })

  it("leaves out a course deleted since, and still knows a suggestion from a typed topic", () => {
    const views = toTopicViews(
      [
        topic("a", { course_ids: ["gone", "c2"] }),
        topic("b", { course_ids: ["gone"] }),
        topic("c", { course_ids: [], status: "kept" }),
      ],
      courses,
      [],
      { passages: [], files: [] },
    )
    expect(views.map((v) => [v.courses, v.typed])).toEqual([
      [["Hip rehab"], false],
      [[], false],
      [[], true],
    ])
  })
})

// T3: under "Courses" a topic he added himself said "You added this", which is no course.
it.each([
  [["A"], false, "none", "A"],
  [["A", "B"], false, "none", "A, B"],
  [["A", "B", "C", "D"], false, "none", "A, B and 2 more"],
  [["A"], true, "ready", "A"],
  [[], false, "none", "Its course was deleted"],
  [[], false, "uncovered", "Its course was deleted"],
  [[], true, "ready", "Its course was deleted"],
  [[], true, "uncovered", "No course covers it yet"],
  // Nobody has looked in the courses for it, so it is not said that none covers it.
  [[], true, "none", "Shown when its page is written"],
  [[], true, "writing", "Shown when its page is written"],
  [[], true, "failed", "Shown when its page is written"],
] as const)("the courses %j, typed %s, with a page that is %s: %s", (names, typed, page, line) => {
  expect(coursesLine({ courses: [...names], typed, page })).toBe(line)
})

it("has the courses its page draws on too, once each and in the order of the courses, and none that was deleted", () => {
  const page = (topic_id: string, ...ids: string[]) =>
    ({
      ...{ topic_id, status: "ready" },
      content: { covered: ids.length > 0, courses: ids.map((course_id) => ({ course_id, title: "Then" })) },
    }) as unknown as StudyTopicPage
  const views = toTopicViews(
    [
      topic("a typed", { course_ids: [], status: "kept" }),
      topic("b typed, found nothing", { course_ids: [], status: "kept" }),
      topic("c found in one", { status: "kept", course_ids: ["c2"] }),
    ],
    courses,
    [page("a typed", "gone", "c2"), page("b typed, found nothing"), page("c found in one", "c2", "c1")],
    null,
  )
  expect(views.map((v) => [v.courses, v.typed])).toEqual([
    [["Hip rehab"], true],
    [[], true],
    [["Shoulder rehab", "Hip rehab"], false],
  ])
})

describe("how each page stands", () => {
  const content = {
    covered: true,
    courses: [{ course_id: "c1", title: "Shoulder rehab" }],
    read_at: "2026-12-18T10:00:00Z",
    sections: {
      summary: [{ text: "A.", cites: ["p1"], course_ids: ["c1"] }],
      agree: [],
      differ: [],
      hands_on: [],
      refer: [],
    },
  }
  const page = (status: string, made: object | null = content) =>
    ({ topic_id: "t", status, content: made }) as unknown as StudyTopicPage
  const stands = (pages: StudyTopicPage[], passages = [{ id: "p1", file_id: "f1", body_areas: [] }]) => {
    const [view] = toTopicViews([topic("t", { status: "kept" })], courses, pages, { passages, files: [] })
    return [view.page, view.outOfDate]
  }

  it.each([
    ["never started", [], "none"],
    ["another topic's", [{ ...page("ready"), topic_id: "other" }], "none"],
    ["waiting", [page("queued", null)], "writing"],
    ["made again", [page("generating")], "writing"],
    ["finished", [page("ready")], "ready"],
    ["failed, the first time", [page("failed", null)], "failed"],
    ["failed, over one that can still be read", [page("failed")], "ready"],
  ])("%s", (_name, pages, state) => {
    expect(stands(pages)).toEqual([state, false])
  })

  it("is out of date when a passage it cites is gone, but not while it is being written", () => {
    expect(stands([page("ready")], [])).toEqual(["ready", true])
    expect(stands([page("generating")], [])).toEqual(["writing", false])
  })

  it("a page that found nothing is uncovered", () => {
    expect(stands([page("ready", { ...content, covered: false })])).toEqual(["uncovered", false])
  })

  it("a covered page is ready", () => {
    expect(stands([page("ready", { ...content, covered: true })])).toEqual(["ready", false])
  })

  it("a page being rewritten is writing, even after an empty one", () => {
    expect(stands([page("generating", { ...content, covered: false })])).toEqual(["writing", false])
  })

  it("is not compared without the library", () => {
    const [view] = toTopicViews([topic("t", { status: "kept" })], courses, [page("ready")], null)
    expect([view.page, view.outOfDate]).toEqual(["ready", false])
  })
})

it("a course has the kept topics found in it, or whose page draws on it", () => {
  const topics = [
    topic("Z found", { status: "kept" }),
    topic("drawn on", { status: "kept", course_ids: [] }),
    topic("suggested"),
    topic("removed", { status: "dismissed" }),
    topic("elsewhere", { status: "kept", course_ids: ["c2"] }),
  ]
  const own = topicsOfCourse("c1", topics, ["drawn on", "removed"])
  expect(own.map((t) => t.title)).toEqual(["drawn on", "Z found"])
})
