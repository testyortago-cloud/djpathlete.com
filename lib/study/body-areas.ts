// The body areas a Study course, passage, topic or question can have: eight that everybody has, and the coach's own
// (study_areas, lib/db/study-areas.ts). Same eight codes, in the same order, as study_area_codes_ok() in migration 00312;
// __tests__/lib/study/body-areas.test.ts keeps the two in step.
export const STUDY_BODY_AREAS = [
  { code: "knee", label: "Knee" },
  { code: "ankle", label: "Ankle and foot" },
  { code: "hamstring", label: "Hamstring and thigh" },
  { code: "hip", label: "Hip and groin" },
  { code: "back", label: "Lower back" },
  { code: "shoulder", label: "Shoulder" },
  { code: "elbow", label: "Elbow, wrist and hand" },
  { code: "neck", label: "Neck and upper back" },
] as const

export type FixedBodyArea = (typeof STUDY_BODY_AREAS)[number]["code"]
/** One of the eight, or the code of one of his own. Random, so that its name is never in a page's address. */
export type StudyBodyArea = FixedBodyArea | `own-${string}`

/** An area with its name. A list of these, from listStudyAreas, is every area the business has. */
export interface BodyArea {
  code: StudyBodyArea
  label: string
}

/** What POST /api/admin/study/areas answers. */
export interface AreaAdded {
  area: BodyArea
  /** How many courses it was found in. */
  courses: number
}

export const STUDY_BODY_AREA_CODES = STUDY_BODY_AREAS.map((a) => a.code) as readonly FixedBodyArea[]

const OWN_CODE = /^own-[0-9a-f]{8}$/
export const isOwnArea = (code: string) => OWN_CODE.test(code)
/** The shape only. Whether an own area is still there is for listStudyAreas to say. */
export const isBodyAreaCode = (code: unknown): code is StudyBodyArea =>
  typeof code === "string" && (isOwnArea(code) || (STUDY_BODY_AREA_CODES as readonly string[]).includes(code))

/** Suggesting topics asks once an area, inside one request: see LONGEST_RUN_MS in suggest-topics.ts. */
export const MAX_OWN_AREAS = 12
export const MAX_AREAS = STUDY_BODY_AREAS.length + MAX_OWN_AREAS
/** The most the database takes (migration 00312). */
export const AREA_NAME_MAX = 40

/** For an area that a question was asked of and that he has deleted since. */
export const AREA_REMOVED = "An area you removed"

/** `areas` are all that the business has. */
export const bodyAreaLabel = (code: StudyBodyArea, areas: readonly BodyArea[]) =>
  areas.find((a) => a.code === code)?.label ?? AREA_REMOVED
