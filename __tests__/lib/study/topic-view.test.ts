import { describe, it, expect } from "vitest"
import type { StudyTopic } from "@/lib/db/study-topics"
import { coursesLine, toTopicViews } from "@/lib/study/topic-view"

const topic = (title: string, over: Partial<StudyTopic> = {}) =>
  ({ id: title, title, body_area: null, status: "suggested", course_ids: ["c1"], ...over }) as StudyTopic
const courses = [
  { id: "c1", title: "Shoulder rehab" },
  { id: "c2", title: "Hip rehab" },
]

describe("toTopicViews", () => {
  it("goes by body area in the fixed order, General last, kept ones first, then by name; never a removed one", () => {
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
    )
    expect(views.map((v) => [v.title, v.area, v.kept])).toEqual([
      ["z knee", "knee", true],
      ["a knee", "knee", false],
      ["A neck", "neck", false],
      ["b neck", "neck", false],
      ["Z general", null, false],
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
    )
    expect(views.map((v) => [v.courses, v.typed])).toEqual([
      [[], true], // kept, so it comes first
      [["Hip rehab"], false],
      [[], false],
    ])
  })
})

it.each([
  [["A"], false, "A"],
  [["A", "B"], false, "A, B"],
  [["A", "B", "C", "D"], false, "A, B and 2 more"],
  [[], true, "You added this"],
  [[], false, "Its course was deleted"],
])("%j is %s", (names, typed, line) => {
  expect(coursesLine({ courses: names, typed })).toBe(line)
})
