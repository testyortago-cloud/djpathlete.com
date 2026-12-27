// functions/src/study/body-areas.ts — TWIN of the codes in lib/study/body-areas.ts (functions/ cannot import lib/).
// Same eight codes, same order; __tests__/lib/study/body-areas.test.ts fails if the two lists drift.
export const STUDY_BODY_AREA_CODES = ["knee", "ankle", "hamstring", "hip", "back", "shoulder", "elbow", "neck"] as const
/** One of the eight, or the code of one of the coach's own (study_areas, migration 00312). */
export type StudyBodyArea = (typeof STUDY_BODY_AREA_CODES)[number] | `own-${string}`
export interface OwnBodyArea {
  code: StudyBodyArea
  label: string
}
