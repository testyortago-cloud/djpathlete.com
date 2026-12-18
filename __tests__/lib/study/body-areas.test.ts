// @vitest-environment node
import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import path from "path"
import { STUDY_BODY_AREAS, STUDY_BODY_AREA_CODES, bodyAreaLabel } from "@/lib/study/body-areas"
import { STUDY_BODY_AREA_CODES as FUNCTIONS_CODES } from "@/functions/src/study/body-areas"

describe("study body areas", () => {
  it("has the eight codes in order", () => {
    expect([...STUDY_BODY_AREA_CODES]).toEqual([
      "knee",
      "ankle",
      "hamstring",
      "hip",
      "back",
      "shoulder",
      "elbow",
      "neck",
    ])
  })

  it("has the exact labels", () => {
    expect(STUDY_BODY_AREAS.map((a) => a.label)).toEqual([
      "Knee",
      "Ankle and foot",
      "Hamstring and thigh",
      "Hip and groin",
      "Lower back",
      "Shoulder",
      "Elbow, wrist and hand",
      "Neck and upper back",
    ])
  })

  it("looks a label up by code", () => {
    expect(bodyAreaLabel("ankle")).toBe("Ankle and foot")
  })

  it.each(["00304_study_library.sql", "00306_study_chunks.sql", "00311_study_questions.sql"])(
    "matches the CHECK list in migration %s, in order",
    (file) => {
      const sql = readFileSync(path.join(process.cwd(), "supabase/migrations", file), "utf8")
      const m = sql.match(/check \(body_areas <@ array\[([^\]]+)\]/)
      expect(m).not.toBeNull()
      const codes = m![1].split(",").map((s) => s.trim().replace(/'/g, ""))
      expect(codes).toEqual([...STUDY_BODY_AREA_CODES])
    },
  )

  it("matches the CHECK list in migration 00308_study_topics.sql, in order", () => {
    const sql = readFileSync(path.join(process.cwd(), "supabase/migrations/00308_study_topics.sql"), "utf8")
    const codes = sql
      .match(/check \(body_area in \(([^)]+)\)/)![1]
      .split(",")
      .map((s) => s.trim().replace(/'/g, ""))
    expect(codes).toEqual([...STUDY_BODY_AREA_CODES])
  })

  it("the functions/ twin has the same codes in the same order", () => {
    expect([...FUNCTIONS_CODES]).toEqual([...STUDY_BODY_AREA_CODES])
  })
})
