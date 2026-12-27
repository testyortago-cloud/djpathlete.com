// @vitest-environment node
import { describe, it, expect } from "vitest"
import {
  studyAskSchema,
  studyCourseCreateSchema,
  studyCourseUpdateSchema,
  studyModuleCreateSchema,
  studyLessonCreateSchema,
  studyReorderSchema,
  studyAreaCreateSchema,
  studyTopicCreateSchema,
  studyFileKindSchema,
} from "@/lib/validators/study"

const ID = "00000000-0000-0000-0000-000000000001"

describe("studyCourseCreateSchema", () => {
  it("accepts a normal course and trims the title", () => {
    const r = studyCourseCreateSchema.parse({ title: "  ACL return to sport  ", body_areas: ["knee", "hip"] })
    expect(r.title).toBe("ACL return to sport")
  })
  it("rejects an unknown area", () => {
    expect(studyCourseCreateSchema.safeParse({ title: "x", body_areas: ["calf"] }).success).toBe(false)
  })
  it("rejects 9 areas", () => {
    const nine = ["knee", "ankle", "hamstring", "hip", "back", "shoulder", "elbow", "neck", "knee"]
    expect(studyCourseCreateSchema.safeParse({ title: "x", body_areas: nine }).success).toBe(false)
  })
  it("rejects duplicate areas", () => {
    expect(studyCourseCreateSchema.safeParse({ title: "x", body_areas: ["knee", "knee"] }).success).toBe(false)
  })
  it("rejects an empty or blank title", () => {
    expect(studyCourseCreateSchema.safeParse({ title: "", body_areas: [] }).success).toBe(false)
    expect(studyCourseCreateSchema.safeParse({ title: "   ", body_areas: [] }).success).toBe(false)
  })
  it("rejects a title over 200 characters and notes over 5000", () => {
    expect(studyCourseCreateSchema.safeParse({ title: "a".repeat(201), body_areas: [] }).success).toBe(false)
    expect(studyCourseCreateSchema.safeParse({ title: "x", body_areas: [], notes: "a".repeat(5001) }).success).toBe(
      false,
    )
  })
  it.each([
    ["source", 201, "Keep this under 200 characters."],
    ["notes", 5001, "Keep the notes under 5,000 characters."],
  ])("says in plain words that the %s is too long", (field, length, sentence) => {
    const r = studyCourseUpdateSchema.safeParse({ [field]: "a".repeat(length) })
    expect(r.error?.issues[0].message).toBe(sentence)
  })
})

describe("studyCourseUpdateSchema", () => {
  it("is partial and takes terms_ok", () => {
    expect(studyCourseUpdateSchema.parse({ terms_ok: true })).toEqual({ terms_ok: true })
    expect(studyCourseUpdateSchema.parse({})).toEqual({})
  })
  it("still checks the fields it is given", () => {
    expect(studyCourseUpdateSchema.safeParse({ body_areas: ["calf"] }).success).toBe(false)
  })
})

describe("modules, lessons, reorder, file kind", () => {
  it("accepts a repo-style guid (fails zod .uuid())", () => {
    expect(studyModuleCreateSchema.safeParse({ course_id: ID, title: "Week 1" }).success).toBe(true)
    expect(studyLessonCreateSchema.safeParse({ module_id: ID, title: "Intro" }).success).toBe(true)
  })
  it("rejects a non-guid and an empty title", () => {
    expect(studyModuleCreateSchema.safeParse({ course_id: "nope", title: "Week 1" }).success).toBe(false)
    expect(studyLessonCreateSchema.safeParse({ module_id: ID, title: "" }).success).toBe(false)
  })
  it("reorder needs 1..500 guids", () => {
    expect(studyReorderSchema.safeParse({ ids: [ID] }).success).toBe(true)
    expect(studyReorderSchema.safeParse({ ids: [] }).success).toBe(false)
    expect(studyReorderSchema.safeParse({ ids: Array(501).fill(ID) }).success).toBe(false)
  })
  it("file kind is the five kinds", () => {
    for (const k of ["pdf", "document", "image", "video", "loom"]) {
      expect(studyFileKindSchema.safeParse(k).success).toBe(true)
    }
    expect(studyFileKindSchema.safeParse("audio").success).toBe(false)
  })
})

describe("studyTopicCreateSchema", () => {
  const parse = (body: object) => studyTopicCreateSchema.safeParse(body)
  it("cleans the spacing, and an area left out is none", () => {
    expect(parse({ title: "  Hamstring \n  strain " }).data).toEqual({ title: "Hamstring strain", body_area: null })
    expect(parse({ title: "x", body_area: "hip" }).data).toEqual({ title: "x", body_area: "hip" })
  })
  it("counts the 120 characters after cleaning", () => {
    expect(parse({ title: ` ${"a".repeat(120)}   ` }).success).toBe(true)
    expect(parse({ title: "a".repeat(121) }).success).toBe(false)
  })
  it.each([[{ title: "  " }], [{}], [{ title: "x", body_area: "calf" }], [{ title: "x", body_area: "" }]])(
    "refuses %j",
    (body) => {
      expect(parse(body).success).toBe(false)
    },
  )
})

describe("studyAreaCreateSchema", () => {
  const parse = (label: unknown) => studyAreaCreateSchema.safeParse({ label, confirm: true, shownUsd: 0.01 })
  it("cleans the spacing, and counts 2 to 40 characters after it", () => {
    expect(parse("  Calf \n and  shin ").data?.label).toBe("Calf and shin")
    expect(parse(` ${"a".repeat(40)} `).success).toBe(true)
  })
  it.each([[undefined], [""], [" a "], ["a".repeat(41)], [7]])("refuses %j", (label) => {
    expect(parse(label).success).toBe(false)
  })
})

describe("studyAskSchema", () => {
  it("cleans the spaces of a question, and asks all the courses when nothing is chosen", () => {
    expect(studyAskSchema.parse({ question: "  How   long\n to hold? " })).toEqual({
      question: "How long to hold?",
      body_areas: [],
      course_ids: [],
    })
  })
  it.each([
    [{}],
    [{ question: " a  " }],
    [{ question: "a".repeat(501) }],
    [{ question: "How long?", body_areas: ["calf"] }],
    [{ question: "How long?", course_ids: ["nope"] }],
  ])("refuses %j", (body) => {
    expect(studyAskSchema.safeParse(body).success).toBe(false)
  })
  it("takes 3 to 500 characters, counted after the cleaning, and one of our ids", () => {
    for (const question of ["Hip", `  ${"a".repeat(500)}  `]) {
      expect(studyAskSchema.safeParse({ question, course_ids: [ID], body_areas: ["neck"] }).success).toBe(true)
    }
  })
})
