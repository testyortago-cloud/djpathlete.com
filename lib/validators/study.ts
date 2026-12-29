import { z } from "zod"
import { AREA_NAME_MAX, MAX_AREAS, isBodyAreaCode, type StudyBodyArea } from "@/lib/study/body-areas"
import { isLoomUrl, NOT_LOOM_LINK } from "@/lib/study/folder-map"
import { QUESTION_MAX } from "@/lib/study/question-view"
import { SEARCH_MAX, SEARCH_MIN } from "@/lib/study/search"
import { cleanTitle, TOPIC_TITLE_MAX } from "@/lib/study/topics"

const title = z.string().trim().min(1, "Give it a title.").max(200, "Keep the title under 200 characters.")

/** The shape only: a route that saves one of his own areas checks that it is still there (missingArea in route-guard.ts). */
const bodyArea = z.custom<StudyBodyArea>(isBodyAreaCode, "That is not a body area.")

export const studyCourseCreateSchema = z.object({
  title,
  source: z.string().max(200, "Keep this under 200 characters.").optional(),
  notes: z.string().max(5000, "Keep the notes under 5,000 characters.").optional(),
  body_areas: z
    .array(bodyArea)
    .max(MAX_AREAS)
    .refine((a) => new Set(a).size === a.length, "Each body area can only be picked once"),
})
export type StudyCourseCreateInput = z.infer<typeof studyCourseCreateSchema>

// terms_ok: true stamps terms_ok_at, false clears it. No default on body_areas: a defaulted field inside
// .partial() would be re-applied on every PATCH and wipe the areas.
export const studyCourseUpdateSchema = studyCourseCreateSchema.partial().extend({ terms_ok: z.boolean().optional() })
export type StudyCourseUpdateInput = z.infer<typeof studyCourseUpdateSchema>

// z.guid(), not .uuid(): repo ids like 00000000-0000-0000-0000-000000000001 fail the stricter check.
export const studyModuleCreateSchema = z.object({ course_id: z.guid(), title })
export type StudyModuleCreateInput = z.infer<typeof studyModuleCreateSchema>

export const studyLessonCreateSchema = z.object({ module_id: z.guid(), title })
export type StudyLessonCreateInput = z.infer<typeof studyLessonCreateSchema>

// Body of a module or lesson rename, and of creating one under a URL that already names the parent.
export const studyTitleSchema = z.object({ title })

export const studyReorderSchema = z.object({ ids: z.array(z.guid()).min(1).max(500) })
export type StudyReorderInput = z.infer<typeof studyReorderSchema>

export const studyFileKindSchema = z.enum(["pdf", "document", "image", "video", "loom"])
export type StudyFileKind = z.infer<typeof studyFileKindSchema>

const studyGenerateKind = z.enum(
  ["overview", "report", "audio"],
  "Only the overview, the report and the audio can be made.",
)
export const studyGenerateQuerySchema = z.object({ kind: studyGenerateKind })

/** A link to one video on Loom. */
export const loomLinkSchema = z.string().trim().max(2000).refine(isLoomUrl, NOT_LOOM_LINK)

/** Starting anything that spends money: the caller must say outright that the coach said yes. */
const costAccepted = {
  confirm: z.literal(true, "Press the button in the box first."),
  /** The cost when the coach was asked. No page shows it. The route refuses to start anything dearer. z.number() refuses NaN and Infinity. */
  shownUsd: z.number("Press the button in the box first.").min(0, "Press the button in the box first."),
}

export const studyTopicGenerateSchema = z.object({ mode: z.enum(["new", "resume"]), ...costAccepted })
export const studyGenerateSchema = studyTopicGenerateSchema.extend({ kind: studyGenerateKind })

export const studySuggestTopicsSchema = z.object(costAccepted)

const areaName = "Give the area a name."
export const studyAreaCreateSchema = z.object({
  label: z
    .string(areaName)
    .transform(cleanTitle)
    .pipe(z.string().min(2, areaName).max(AREA_NAME_MAX, `Keep the name to ${AREA_NAME_MAX} characters or fewer.`)),
  ...costAccepted,
})

/** The most that can be sorted by itself at once: the answer has to fit in one call. */
export const MOST_TO_SORT = 300
const TOO_MANY_TO_SORT = `That is more than can be sorted at once. The most is ${MOST_TO_SORT}.`
const toSort = <T extends z.ZodType>(item: T) => z.array(item).min(1).max(MOST_TO_SORT, TOO_MANY_TO_SORT)
/** The titles on his screen that something may be put in. */
const groups = z.array(z.string().max(200)).max(500)
export const studyOrganizeSuggestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("courses"), groups, items: toSort(z.guid()) }),
  z.object({ kind: z.literal("files"), course_id: z.guid(), groups, items: toSort(z.guid()) }),
  /** Files that are not uploaded yet: their names. */
  z.object({ kind: z.literal("upload"), groups, items: toSort(z.string().min(1).max(255)) }),
])
export type StudyOrganizeSuggestInput = z.infer<typeof studyOrganizeSuggestSchema>

/** A whole arrangement: the folders with their courses, or the modules with their files, and what is in none. */
const arrangement = z.object({
  groups: z
    .array(z.object({ id: z.guid(), title, items: z.array(z.guid()).max(2000) }))
    .max(500, "That is too many. The most is 500."),
  rest: z.array(z.guid()).max(5000),
})
export type StudyArrangement = z.infer<typeof arrangement>
/** `was`: what the page showed before he changed it. When that is not so any more, nothing is saved. */
export const studyArrangeSchema = arrangement.extend({ was: arrangement })
export type StudyArrangeInput = z.infer<typeof studyArrangeSchema>

export const studyTopicCreateSchema = z.object({
  title: z
    .string("Give the topic a name.")
    .transform(cleanTitle)
    .pipe(
      z
        .string()
        .min(1, "Give the topic a name.")
        .max(TOPIC_TITLE_MAX, `Keep the name to ${TOPIC_TITLE_MAX} characters or fewer.`),
    ),
  body_area: bodyArea.nullable().default(null),
})
export type StudyTopicCreateInput = z.infer<typeof studyTopicCreateSchema>

export const studyAskSchema = z.object({
  question: z
    .string("Type a question.")
    .transform(cleanTitle)
    .pipe(
      z
        .string()
        .min(3, "Type a question.")
        .max(QUESTION_MAX, `Keep the question to ${QUESTION_MAX} characters or fewer.`),
    ),
  /** None chosen: all of them. */
  body_areas: z.array(bodyArea).max(MAX_AREAS).default([]),
  course_ids: z.array(z.guid()).max(500).default([]),
})

const tooShort = `Type at least ${SEARCH_MIN} letters.`
export const studySearchSchema = z.object({
  words: z
    .string(tooShort)
    .trim()
    .min(SEARCH_MIN, tooShort)
    .max(SEARCH_MAX, `Keep it to ${SEARCH_MAX} characters or fewer.`),
})

/** Checking a topic's page, or undoing it: the text it is for, by when that was made (the row's generated_at). */
export const studyTopicCheckSchema = z.object({
  generated_at: z.iso.datetime({ offset: true, error: "Refresh the page and try again." }),
})

export const FLAG_NOTE_MAX = 500
/** A line of a write-up exactly as it is shown, and what is wrong with it. */
export const studyLineFlagSchema = z.object({
  line: z.string().min(1),
  note: z
    .string()
    .trim()
    .max(FLAG_NOTE_MAX, `Keep the note to ${FLAG_NOTE_MAX} characters or fewer.`)
    .optional()
    .transform((note) => note || null),
})
export type StudyLineFlagInput = z.infer<typeof studyLineFlagSchema>

/** The only change a topic can be given. Removing one is a DELETE. */
export const studyTopicKeepSchema = z.object({ status: z.literal("kept") })

/** What the coach can do with a gap. "drafted" only undoes dismissing one that was: see FOLLOWS in lib/db/study-questions.ts. */
export const studyGapStatusSchema = z.object({ status: z.enum(["dismissed", "open", "drafted"]) })
