// lib/db/study-outputs.ts — what Study has written: one row per course and kind (migration 00307), and one per topic (00309).
// Tenant-scoped like study-courses.ts. The writing itself is functions/src/study/generate-write-up.ts.
import { createServiceRoleClient } from "@/lib/supabase"
import type { StudyFileKind } from "@/lib/validators/study"
import type { AudioContent, AudioDraft } from "@/lib/study/audio-plan"
import type { OverviewContent } from "@/lib/study/overview-plan"
import type { ReportContent } from "@/lib/study/report-plan"
import type { TopicContent, TopicDraft } from "@/lib/study/topic-plan"

export type StudyOutputKind = "overview" | "report" | "audio" | "slides" | "topic"
export type StudyOutputStatus = "queued" | "generating" | "ready" | "failed"

/** What each kind made from a course keeps in content. The slides have none: they are drawn from the overview. */
interface WriteUpContents {
  overview: OverviewContent
  report: ReportContent
  audio: AudioContent
}
/** And in draft: the same, except for the audio. */
interface WriteUpDrafts extends Omit<WriteUpContents, "audio"> {
  audio: AudioDraft
}
export type WriteUpKind = keyof WriteUpContents

export interface StudyOutput<K extends WriteUpKind = "overview"> {
  id: string
  business_id: string
  course_id: string
  kind: K
  status: StudyOutputStatus
  /** The last FINISHED write-up; stays while a new run is going or after one fails. */
  content: WriteUpContents[K] | null
  /** The run in progress. Never shown. */
  draft: WriteUpDrafts[K] | null
  error: string | null
  dropped_lines: number
  model: string | null
  cost_usd: number
  run_token: string
  created_by: string | null
  generated_at: string | null
  created_at: string
  updated_at: string
}

/** A topic's page: the same row, for a topic and no course. */
export interface StudyTopicOutput extends Omit<StudyOutput, "course_id" | "kind" | "content" | "draft"> {
  topic_id: string
  kind: "topic"
  content: TopicContent | null
  draft: TopicDraft | null
  /** When somebody read the finished page and marked it as checked (migration 00310), and who; null for who has left. */
  checked_at: string | null
  checked_by: string | null
}
/** Enough of every topic's page to say how it stands. */
export type StudyTopicPage = Pick<StudyTopicOutput, "topic_id" | "status" | "content">

/** What a run is for. */
type StudyOutputSubject =
  | { kind: Exclude<StudyOutputKind, "topic">; courseId: string }
  | { kind: "topic"; topicId: string }

/** Where a cited passage is: its course and file, and the page or the seconds. */
export interface StudySource {
  courseId: string
  fileId: string
  fileName: string
  page: number | null
  seconds: number | null
  /** Of a video or a Loom: the second it ends at. */
  until: number | null
  /**
   * The passage to ask for its picture: the same one for every passage of one page, photo or video moment, so one
   * picture has one address. Null when it has none. Where it is stored stays on the server.
   */
  pictureOf: string | null
}

function getClient() {
  return createServiceRoleClient()
}

function fail(op: string, error: { code?: string; message?: string }): never {
  throw new Error(`${op} failed (${error.code}): ${error.message}`)
}

export async function getStudyOutput<K extends WriteUpKind>(
  businessId: string,
  courseId: string,
  kind: K,
): Promise<StudyOutput<K> | null> {
  const { data, error } = await getClient()
    .from("study_outputs")
    .select("*")
    .eq("business_id", businessId)
    .eq("course_id", courseId)
    .eq("kind", kind)
    .maybeSingle()
  if (error) fail("getStudyOutput", error)
  return (data as StudyOutput<K> | null) ?? null
}

export async function getStudyTopicOutput(businessId: string, topicId: string): Promise<StudyTopicOutput | null> {
  const { data, error } = await getClient()
    .from("study_outputs")
    .select("*")
    .eq("business_id", businessId)
    .eq("topic_id", topicId)
    .maybeSingle()
  if (error) fail("getStudyTopicOutput", error)
  return (data as StudyTopicOutput | null) ?? null
}

/** The finished write-up of any kind, null in it when there is none yet. Null when no such row is in this business. */
export async function getStudyOutputContent(
  businessId: string,
  id: string,
): Promise<{ content: WriteUpContents[WriteUpKind] | TopicContent | null } | null> {
  const { data, error } = await getClient()
    .from("study_outputs")
    .select("content")
    .eq("business_id", businessId)
    .eq("id", id)
    .maybeSingle()
  if (error) fail("getStudyOutputContent", error)
  return data as { content: WriteUpContents[WriteUpKind] | TopicContent | null } | null
}

/** Every topic's page of the business, in one read. */
// ponytail: whole pages, to know what they cite. Some 10 KB each; store the cited ids beside them if there are hundreds.
export async function listStudyTopicPages(businessId: string): Promise<StudyTopicPage[]> {
  const PAGE = 1000 // PostgREST answers 1000 rows at most
  const out: StudyTopicPage[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await getClient()
      .from("study_outputs")
      .select("topic_id, status, content")
      .eq("business_id", businessId)
      .eq("kind", "topic")
      .order("id")
      .range(from, from + PAGE - 1)
    if (error) fail("listStudyTopicPages", error)
    const rows = (data ?? []) as StudyTopicPage[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

/** The topics whose finished page has a line from this course. */
export async function listTopicIdsFromCourse(businessId: string, courseId: string): Promise<string[]> {
  const { data, error } = await getClient()
    .from("study_outputs")
    .select("topic_id")
    .eq("business_id", businessId)
    .eq("kind", "topic")
    .contains("content", { courses: [{ course_id: courseId }] })
  if (error) fail("listTopicIdsFromCourse", error)
  return ((data ?? []) as { topic_id: string }[]).map((r) => r.topic_id)
}

/**
 * Marks a topic's page as checked by `userId`, or takes the mark off (null). Only the text made at `generatedAt`: false,
 * and nothing is changed, when the page has been made again since, is being made again, or there is none. After a run
 * that failed the old text is still the one on the page. Not while a run waits or writes: any write moves updated_at, and
 * the reaper (functions/src/study/reap-stale.ts) goes by that to find a run that died.
 */
export async function setStudyTopicCheck(
  businessId: string,
  topicId: string,
  generatedAt: string,
  userId: string | null,
): Promise<boolean> {
  const { data, error } = await getClient()
    .from("study_outputs")
    .update({ checked_at: userId && new Date().toISOString(), checked_by: userId })
    .eq("business_id", businessId)
    .eq("topic_id", topicId)
    .eq("generated_at", generatedAt)
    .in("status", ["ready", "failed"])
    .select("id")
  if (error) fail("setStudyTopicCheck", error)
  return (data ?? []).length > 0
}

/**
 * Starts a run, or answers null when one is already going (or, for "resume", when there is nothing to carry on). The
 * database decides: the update moves only a row that is not running, and the unique (course_id, kind), or (topic_id),
 * lets only one first run in. So two clicks at once start one run.
 * "new" clears the draft and starts the cost again. "resume" keeps both, and moves only a failed row that has a draft:
 * its price is for what is left, so it must never start a whole run. content is never touched here.
 */
export async function claimStudyOutput(
  businessId: string,
  { mode, userId, ...subject }: { mode: "new" | "resume"; userId: string | null } & StudyOutputSubject,
): Promise<{ id: string; runToken: string } | null> {
  const { kind } = subject
  const [column, subjectId] =
    subject.kind === "topic" ? (["topic_id", subject.topicId] as const) : (["course_id", subject.courseId] as const)
  const db = getClient()
  const runToken = crypto.randomUUID()
  const run = { status: "queued", run_token: runToken, error: null, created_by: userId }

  if (mode === "resume") {
    const resumed = await db
      .from("study_outputs")
      .update(run)
      .eq("business_id", businessId)
      .eq(column, subjectId)
      .eq("kind", kind)
      .eq("status", "failed")
      .not("draft", "is", null)
      .select("id")
    if (resumed.error) fail("claimStudyOutput", resumed.error)
    const row = (resumed.data as { id: string }[] | null)?.[0]
    return row ? { id: row.id, runToken } : null
  }

  const restarted = await db
    .from("study_outputs")
    .update({ ...run, draft: null, cost_usd: 0, dropped_lines: 0 })
    .eq("business_id", businessId)
    .eq(column, subjectId)
    .eq("kind", kind)
    .in("status", ["ready", "failed"])
    .select("id")
  if (restarted.error) fail("claimStudyOutput", restarted.error)
  const existing = (restarted.data ?? []) as { id: string }[]
  if (existing.length) return { id: existing[0].id, runToken }

  const first = await db
    .from("study_outputs")
    .insert({ ...run, business_id: businessId, [column]: subjectId, kind })
    .select("id")
    .single()
  // 23505: the row is there, so it is being written, or another click just started it.
  if (first.error?.code === "23505") return null
  if (first.error) fail("claimStudyOutput", first.error)
  return { id: (first.data as { id: string }).id, runToken }
}

/** A claimed run that could not be sent goes to "failed". Only this run, and only while nothing has started it. */
export async function failStudyOutput(businessId: string, id: string, runToken: string, reason: string): Promise<void> {
  const { error } = await getClient()
    .from("study_outputs")
    .update({ status: "failed", error: reason })
    .eq("business_id", businessId)
    .eq("id", id)
    .eq("run_token", runToken)
    .eq("status", "queued")
  if (error) fail("failStudyOutput", error)
}

/** Ids per query, so they never make the URL too long. */
const IDS_PER_QUERY = 100
const inBatches = (ids: string[]) =>
  Array.from({ length: Math.ceil(ids.length / IDS_PER_QUERY) }, (_, i) =>
    ids.slice(i * IDS_PER_QUERY, (i + 1) * IDS_PER_QUERY),
  )

/** Cited passage ids to where they are. An id that is gone (its file was deleted or read again) is absent. */
export async function resolveStudySources(businessId: string, passageIds: string[]): Promise<Map<string, StudySource>> {
  const db = getClient()
  const passages: {
    id: string
    course_id: string
    file_id: string
    page_number: number | null
    start_seconds: number | null
    end_seconds: number | null
    snapshot_path: string | null
  }[] = []
  for (const ids of inBatches([...new Set(passageIds)])) {
    const { data, error } = await db
      .from("study_chunks")
      .select("id, course_id, file_id, page_number, start_seconds, end_seconds, snapshot_path")
      .eq("business_id", businessId)
      .in("id", ids)
    if (error) fail("resolveStudySources", error)
    passages.push(...((data ?? []) as typeof passages))
  }
  const files = new Map<string, { original_name: string; kind: StudyFileKind }>()
  for (const ids of inBatches([...new Set(passages.map((p) => p.file_id))])) {
    const { data, error } = await db
      .from("study_files")
      .select("id, original_name, kind")
      .eq("business_id", businessId)
      .in("id", ids)
    if (error) fail("resolveStudySources", error)
    for (const f of (data ?? []) as { id: string; original_name: string; kind: StudyFileKind }[]) files.set(f.id, f)
  }
  // The lowest id of those asked for, not the first answered: the database may answer in any order, and a picture whose
  // address changed would load again at every refresh.
  const pictureOf = new Map<string, string>()
  for (const { id, snapshot_path } of passages) {
    if (snapshot_path && !(pictureOf.get(snapshot_path)! < id)) pictureOf.set(snapshot_path, id)
  }
  return new Map(
    passages.flatMap(({ id, course_id, file_id, page_number, start_seconds, end_seconds, snapshot_path }) => {
      const file = files.get(file_id)
      if (!file) return []
      // A picture is stored as a one-page file; "page 1" of a photo says nothing.
      const page = file.kind === "image" ? null : page_number
      const source = {
        courseId: course_id,
        fileId: file_id,
        fileName: file.original_name,
        page,
        seconds: start_seconds,
        until: end_seconds,
      }
      return [[id, { ...source, pictureOf: pictureOf.get(snapshot_path ?? "") ?? null }] as const]
    }),
  )
}
