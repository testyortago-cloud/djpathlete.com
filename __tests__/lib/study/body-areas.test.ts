// @vitest-environment node
import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import path from "path"
import {
  AREA_NAME_MAX,
  MAX_OWN_AREAS,
  STUDY_BODY_AREAS,
  STUDY_BODY_AREA_CODES,
  bodyAreaLabel,
  isBodyAreaCode,
  isOwnArea,
} from "@/lib/study/body-areas"
import { STUDY_BODY_AREA_CODES as FUNCTIONS_CODES } from "@/functions/src/study/body-areas"

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8")
const sql = read("supabase/migrations/00312_study_own_areas.sql")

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

  it("looks a label up by code, also of his own, and says it of one that is gone", () => {
    const areas = [...STUDY_BODY_AREAS, { code: "own-0a1b2c3d", label: "Calf" } as const]
    expect(bodyAreaLabel("ankle", areas)).toBe("Ankle and foot")
    expect(bodyAreaLabel("own-0a1b2c3d", areas)).toBe("Calf")
    expect(bodyAreaLabel("own-0a1b2c3d", STUDY_BODY_AREAS)).toBe("An area you removed")
  })

  it.each([
    ["knee", true, false],
    ["own-0a1b2c3d", true, true],
    ["own-0A1B2C3D", false, false],
    ["own-calf", false, false],
    ["own-0a1b2c3d ", false, false],
    ["calf", false, false],
    ["", false, false],
  ])("%s is a code: %s, one of his own: %s", (code, known, own) => {
    expect([isBodyAreaCode(code), isOwnArea(code)]).toEqual([known, own])
  })

  it("the database takes the same eight codes in order, and the same shape of his own", () => {
    const codes = sql.match(/c = any \(array\[([^\]]+)\]/)![1].split(",")
    expect(codes.map((s) => s.trim().replace(/'/g, ""))).toEqual([...STUDY_BODY_AREA_CODES])
    expect(sql.match(/\^own-\[0-9a-f\]\{8\}\$/g)).toHaveLength(2)
    expect(sql).toContain(`char_length(label) between 2 and ${AREA_NAME_MAX}`)
  })

  it("every column with an area is held to that list", () => {
    for (const table of ["study_courses", "study_chunks", "study_questions", "study_topics"]) {
      expect(sql).toMatch(new RegExp(`alter table public\\.${table} add constraint .*\\n.*study_area_codes_ok`))
    }
  })

  it("the functions/ twin has the same codes in the same order, and the names that the sorting shows the model", () => {
    expect([...FUNCTIONS_CODES]).toEqual([...STUDY_BODY_AREA_CODES])
    const names = read("functions/src/study/tag-own-areas.ts").match(/const FIXED = \[([^\]]+)\]/)![1]
    expect([...names.matchAll(/"([^"]+)"/g)].map((m) => m[1])).toEqual(STUDY_BODY_AREAS.map((a) => a.label))
    // One capital letter each in the prompt.
    expect(STUDY_BODY_AREAS.length + MAX_OWN_AREAS).toBeLessThanOrEqual(26)
  })
})
