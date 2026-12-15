// The body areas a Study course can be tagged with. Same eight codes, in the same order, as the CHECK on
// study_courses.body_areas (migration 00304); __tests__/lib/study/body-areas.test.ts keeps the two in step.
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

export type StudyBodyArea = (typeof STUDY_BODY_AREAS)[number]["code"]

/** The codes as a tuple, for z.enum(). */
export const STUDY_BODY_AREA_CODES = STUDY_BODY_AREAS.map((a) => a.code) as unknown as readonly [
  StudyBodyArea,
  ...StudyBodyArea[],
]

export function bodyAreaLabel(code: StudyBodyArea): string {
  return STUDY_BODY_AREAS.find((a) => a.code === code)!.label
}
