// @vitest-environment node
import { it, expect } from "vitest"
import type { StudySource } from "@/lib/db/study-outputs"
import { STUDY_BODY_AREAS, type BodyArea } from "@/lib/study/body-areas"
import * as view from "@/lib/study/question-view"

const { toGapView } = view
type Args<F extends (...args: never[]) => unknown> = Parameters<F>
const toQuestionView = (
  asked: Args<typeof view.toQuestionView>[0],
  courses: Args<typeof view.toQuestionView>[1],
  sources: Args<typeof view.toQuestionView>[2],
) => view.toQuestionView(asked, courses, sources, STUDY_BODY_AREAS)
const toRecentQuestion = (
  asked: Args<typeof view.toRecentQuestion>[0],
  courses: Args<typeof view.toRecentQuestion>[1],
  sources: Args<typeof view.toRecentQuestion>[2],
  areas: readonly BodyArea[] = STUDY_BODY_AREAS,
) => view.toRecentQuestion(asked, courses, sources, areas)

const source = (courseId: string, page: number): StudySource => ({
  courseId,
  fileId: `f-${courseId}`,
  fileName: `${courseId}.pdf`,
  page,
  seconds: null,
  until: null,
  pictureOf: courseId === "c1" ? "p1" : null,
})
const asked = {
  question: "How long?",
  body_areas: [],
  course_ids: [],
  last_asked_at: "2026-12-18T10:00:00.000Z",
  gap_status: null,
  answer: {
    lines: [
      { text: "Hold for 30 seconds.", cites: ["p1", "p2"], course_ids: ["c1", "c2"] },
      { text: "Rest a minute.", cites: ["gone"], course_ids: ["removed"] },
    ],
    left_out: [
      { text: "Hold for 45 seconds.", cites: ["p1"], reason: "unsupported" as const },
      { text: "Made up.", cites: ["invented handle P9"], reason: "unknown_source" as const },
      // Kept above with the other courses' passages: not a point that was lost.
      { text: "Hold for 30 seconds.", cites: ["p3"], reason: "unsupported" as const },
      // Nobody can say what the courses say of this one.
      { text: "Hold for 20 seconds.", cites: ["p1"], reason: "not_checked" as const },
    ],
    unread_files: 3,
  },
}
const courses = [
  { id: "c1", title: "Shoulder" },
  { id: "c2", title: "Neck" },
]
const sources = new Map([
  ["p1", source("c1", 4)],
  ["p2", source("c2", 2)],
])

it("shows the points with their courses, sources and pictures, and only how many were left out", () => {
  expect(toQuestionView(asked, courses, sources)).toEqual({
    question: "How long?",
    askedOn: "18 Dec 2026",
    covered: true,
    filtered: false,
    askedOf: [],
    points: [
      {
        text: "Hold for 30 seconds.",
        courses: ["Shoulder", "Neck"],
        sources: [
          {
            label: "c1.pdf, page 4",
            href: "/admin/study/courses/c1/files/f-c1?page=4",
            pictureUrl: "/api/admin/study/passages/p1/picture",
          },
          { label: "c2.pdf, page 2", href: "/admin/study/courses/c2/files/f-c2?page=2", pictureUrl: null },
        ],
      },
      {
        text: "Rest a minute.",
        courses: ["A course you removed"],
        sources: [{ label: "Source removed", href: null, pictureUrl: null }],
      },
    ],
    leftOut: 2,
    notChecked: 1,
    unreadFiles: 3,
    onGapList: false,
  })
})

it.each([
  ["open", true],
  ["drafted", true],
  ["dismissed", false],
  [null, false],
] as const)("with a gap status of %s, on the gap list: %j", (gap_status, onGapList) => {
  const answer = { lines: [], left_out: [], unread_files: 0 }
  expect(toQuestionView({ ...asked, answer, gap_status }, courses, sources).onGapList).toBe(onGapList)
})

it("a gap is shown with how often, its two days and how it stands", () => {
  const gap = {
    id: "g1",
    question: "How long?",
    times_asked: 3,
    created_at: "2026-12-17T10:00:00+00:00",
    last_asked_at: "2026-12-19T10:00:00+00:00",
    gap_status: "drafted" as const,
    topic_id: null,
  }
  expect(toGapView({ ...gap, topic_id: "t1" }).topicId).toBe("t1")
  expect(toGapView(gap)).toEqual({
    id: "g1",
    question: "How long?",
    timesAsked: 3,
    firstAsked: "17 Dec 2026",
    lastAsked: "19 Dec 2026",
    status: "drafted",
    topicId: null,
  })
})

it.each([
  [{ body_areas: ["knee" as const] }, true],
  [{ course_ids: ["c1"] }, true],
  [{}, false],
])("says whether only some courses or areas were asked: %j", (filter, filtered) => {
  const view = toQuestionView(
    { ...asked, ...filter, answer: { lines: [], left_out: [], unread_files: 0 } },
    courses,
    sources,
  )
  expect(view).toMatchObject({ covered: false, filtered, points: [], leftOut: 0, notChecked: 0, unreadFiles: 0 })
})

it("a question asked before is the same, with how often, the names of what it was asked of, and what asks it again", () => {
  const row = { ...asked, id: "q1", times_asked: 3 }
  expect(toRecentQuestion(row, courses, sources)).toEqual({
    ...toQuestionView(asked, courses, sources),
    id: "q1",
    timesAsked: 3,
    area: null,
    courseId: null,
  })
  expect(toRecentQuestion({ ...row, body_areas: ["elbow"], course_ids: ["c2"] }, courses, sources)).toMatchObject({
    askedOf: ["Elbow, wrist and hand", "Neck"],
    area: "elbow",
    courseId: "c2",
  })
})

it("an area of his own is named, and one he deleted since is named as removed and cannot be chosen again", () => {
  const row = { ...asked, id: "q1", times_asked: 1, body_areas: ["own-0a1b2c3d" as const] }
  const own = { code: "own-0a1b2c3d", label: "Calf and shin" } as const
  expect(toRecentQuestion(row, courses, sources, [...STUDY_BODY_AREAS, own])).toMatchObject({
    askedOf: ["Calf and shin"],
    area: "own-0a1b2c3d",
  })
  expect(toRecentQuestion(row, courses, sources)).toMatchObject({
    filtered: true,
    askedOf: ["An area you removed"],
    area: null,
  })
})

it("a course removed since is named as removed, and cannot be chosen again", () => {
  const row = { ...asked, id: "q1", times_asked: 1, course_ids: ["gone"] }
  expect(toRecentQuestion(row, courses, sources)).toMatchObject({
    filtered: true,
    askedOf: ["A course you removed"],
    courseId: null,
  })
})
