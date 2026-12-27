"use client"

// components/admin/study/AskPanel.tsx — "Ask your courses": the question box, the answer that has just come back, and
// the questions asked before. Every question sent costs money, so only one is ever on its way, and opening an old one
// sends nothing.
import { startTransition, useEffect, useId, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ChevronRight, LoaderCircle, RotateCcw, Send, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DataTable,
  DataTableBadge,
  DataTableCard,
  DataTableCell,
  DataTableEmpty,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from "@/components/ui/data-table"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { PointList } from "@/components/admin/study/Points"
import { SELECT, TAP } from "@/components/admin/study/WriteUpPanel"
import { ConfirmDelete } from "@/components/admin/study/inline-controls"
import {
  QUESTION_DELETED,
  QUESTION_GONE,
  STUDY_API,
  deleteQuestion,
  messageOf,
  serverAnswers,
  statusOf,
  studyApi,
} from "@/components/admin/study/study-api"
import { leftOutNote } from "@/components/admin/study/write-up-words"
import type { BodyArea } from "@/lib/study/body-areas"
import { costLabel, QUESTION_USD } from "@/lib/study/estimate"
import { PART_NOT_CHECKED, QUESTION_MAX, type QuestionView, type RecentQuestion } from "@/lib/study/question-view"
import { cn } from "@/lib/utils"

/** What is in the box. "" is all of them. */
type Asked = { question: string; area: string; course: string }
type Reply = { answer: QuestionView; problem: string | null }

const WAITING =
  "Reading your courses. This can take up to a minute. You can leave this page. The answer will be in your recent questions."
/** The server goes on without us, and what it was paid for is kept: asking again at once would be paid for twice. */
const CONNECTION_LOST =
  "The connection was lost, but your question may still be answered. Wait a minute, then press Look again. Only ask it again if it is not in your recent questions."
const NEARLY_FULL = 50
/** Where it stops when it is scrolled to: below the bar at the top, and above the Messages button. */
const IN_VIEW = "scroll-mt-20 scroll-mb-32 outline-none"

/** Changes when a question is added to the list, and when the last one is counted once more. */
const newest = ([last]: RecentQuestion[]) => last && `${last.id} ${last.timesAsked}`

const unreadNote = (files: number) =>
  files === 1
    ? "1 of your files had not been read when this was asked, so it was not looked at."
    : `${files} of your files had not been read when this was asked, so they were not looked at.`

export function AskPanel({
  courses,
  areas,
  recent,
}: {
  /** `read`: at least one of its files has been. */
  courses: { id: string; title: string; read: boolean }[]
  /** Every one the business has. */
  areas: BodyArea[]
  /** The last asked first. */
  recent: RecentQuestion[]
}) {
  const router = useRouter()
  const box = useRef<HTMLTextAreaElement>(null)
  const status = useRef<HTMLParagraphElement>(null)
  /** The answer, or the problem. */
  const outcome = useRef<HTMLDivElement>(null)
  // Not `busy`: that is not set yet when a second press comes right after the first.
  const onItsWay = useRef(false)
  const [asked, setAsked] = useState<Asked>({ question: "", area: "", course: "" })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [latest, setLatest] = useState<Reply | null>(null)
  const [look, setLook] = useState<"looking" | "no connection" | "list read" | null>(null)
  const [newestBefore, setNewestBefore] = useState<string>()

  // A course he chose can be gone by the next time the list is read. Then the page shows "All courses", and asks them.
  const chosen = { ...asked, course: courses.some((c) => c.id === asked.course) ? asked.course : "" }
  const anyRead = courses.some((c) => c.read)
  const off = busy || !anyRead
  const looking = look === "looking"
  // Not while it looks either: the question may turn out to be answered already.
  const cannotAsk = off || looking || !asked.question.trim()
  const left = QUESTION_MAX - asked.question.length
  const lookWords =
    problem === CONNECTION_LOST && look
      ? {
          looking: "Looking again.",
          "no connection": "Still no connection.",
          "list read":
            newest(recent) === newestBefore ? "Not there yet." : "There is something new in your recent questions.",
        }[look]
      : null

  // On a phone, what comes would be under the edge of the screen, or under the Messages button, which lies over the page.
  useEffect(() => {
    if (busy) status.current?.scrollIntoView({ block: "center" })
    // Unless he is somewhere else on the page by now.
    else if (outcome.current && document.activeElement === document.body) {
      outcome.current.focus({ preventScroll: true })
      outcome.current.scrollIntoView({ block: "nearest" })
    }
  }, [busy, latest, problem])
  useEffect(() => {
    if (looking) status.current?.scrollIntoView({ block: "nearest" })
  }, [looking])

  async function ask({ question, area, course }: Asked) {
    if (onItsWay.current || looking || !question.trim()) return
    onItsWay.current = true
    setAsked({ question, area, course })
    setBusy(true)
    setProblem(null)
    setLatest(null)
    setLook(null)
    setNewestBefore(newest(recent))
    // Puts a phone's keyboard away, which would cover the answer.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    let refresh = true
    try {
      const body = { question, body_areas: area ? [area] : [], course_ids: course ? [course] : [] }
      setLatest(await studyApi<Reply>(`${STUDY_API}/ask`, "POST", body))
      setAsked({ question: "", area, course })
    } catch (err) {
      const status = statusOf(err)
      refresh = !!status && status !== 401
      setProblem(status ? messageOf(err) : CONNECTION_LOST)
    } finally {
      onItsWay.current = false
      setBusy(false)
      // Also when he has left this page: what it looked like is kept for half a minute, without this question. But never
      // without a connection, or signed out: see refreshPage.
      if (refresh) router.refresh()
    }
  }

  async function lookAgain() {
    if (onItsWay.current || looking) return
    onItsWay.current = true
    setLook("looking")
    const connected = await serverAnswers()
    onItsWay.current = false
    if (!connected) return setLook("no connection")
    // Together, so that it is "looking" until the new list is on the page. Only this is in a transition: while one that
    // waits for an answer is open, React holds back every other one, a link he presses too.
    startTransition(() => {
      setLook("list read")
      router.refresh()
    })
  }

  function askAgain({ question, area, courseId }: RecentQuestion) {
    setAsked({ question, area: area ?? "", course: courseId ?? "" })
    setProblem(null)
    box.current?.focus()
  }

  return (
    <div className="space-y-6">
      <form
        className="space-y-4 rounded-xl border border-border bg-white px-4 py-4 shadow-sm sm:px-6"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(chosen)
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="question" className="text-base font-semibold text-primary">
            Ask your courses
          </Label>
          <Textarea
            ref={box}
            id="question"
            rows={3}
            enterKeyHint="send"
            placeholder="Type your question"
            aria-describedby={anyRead ? "question-about" : "nothing-read question-about"}
            className="min-h-24 scroll-mt-32 text-base wrap-anywhere read-only:opacity-60 md:text-base"
            maxLength={QUESTION_MAX}
            disabled={!anyRead}
            readOnly={busy}
            value={asked.question}
            onChange={(e) => setAsked({ ...asked, question: e.target.value })}
            onKeyDown={(e) => {
              // Enter also ends a word in some languages, and that one is not for us.
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              void ask(chosen)
            }}
          />
          {left <= NEARLY_FULL && (
            <p className="text-sm">
              {left} {left === 1 ? "character" : "characters"} left
            </p>
          )}
          {!anyRead && (
            <p id="nothing-read" className="text-sm">
              {courses.length
                ? "Answers come from your files, and none have been read yet. Open a course to see how its files are doing."
                : "Answers come from your courses, and you have none yet. Add a course first, on the Courses tab."}
            </p>
          )}
          <p id="question-about" className="text-sm text-muted-foreground">
            The answer comes only from your courses. A question usually costs 1 to 3 cents, and{" "}
            {costLabel(QUESTION_USD)} when there is a lot to read.
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 space-y-2 sm:w-56">
            <Label htmlFor="question-area">Body area</Label>
            <select
              id="question-area"
              className={cn(SELECT, "w-full truncate")}
              disabled={off}
              value={asked.area}
              onChange={(e) => setAsked({ ...asked, area: e.target.value })}
            >
              <option value="">All body areas</option>
              {areas.map((a) => (
                <option key={a.code} value={a.code}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0 space-y-2 sm:w-72">
            <Label htmlFor="question-course">Course</Label>
            <select
              id="question-course"
              className={cn(SELECT, "w-full truncate")}
              disabled={off}
              value={chosen.course}
              onChange={(e) => setAsked({ ...asked, course: e.target.value })}
            >
              <option value="">All courses</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id} disabled={!c.read}>
                  {c.read ? c.title : `${c.title} (not read yet)`}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" className={cn(TAP, "sm:ml-auto sm:px-6")} disabled={cannotAsk}>
            <Send /> Ask
          </Button>
        </div>
      </form>

      {problem && (
        <div
          ref={outcome}
          tabIndex={-1}
          className={cn(
            IN_VIEW,
            "flex flex-wrap items-center justify-between gap-3 rounded-lg bg-error/10 px-4 py-3 text-sm",
          )}
        >
          <p role="alert">{problem}</p>
          {problem === CONNECTION_LOST ? (
            <Button variant="outline" className={TAP} onClick={() => void lookAgain()}>
              <RotateCcw /> Look again
            </Button>
          ) : (
            <Button variant="outline" className={TAP} disabled={cannotAsk} onClick={() => void ask(chosen)}>
              <RotateCcw /> Try again
            </Button>
          )}
        </div>
      )}

      {/* Always on the page: a screen reader only says what changes in it. Below the problem, whose button stays put. */}
      <p
        ref={status}
        role="status"
        className={cn(
          busy || lookWords
            ? "flex scroll-mb-32 items-center gap-2 rounded-lg bg-white px-4 py-3 text-sm shadow-sm ring-1 ring-border"
            : "sr-only",
        )}
      >
        {(busy || looking) && <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden="true" />}
        {busy ? WAITING : (lookWords ?? (latest && "The answer is ready."))}
      </p>

      {latest && (
        <section
          ref={outcome}
          tabIndex={-1}
          aria-labelledby="answer-to"
          className={cn(
            IN_VIEW,
            "space-y-4 rounded-xl border border-border bg-white px-4 py-4 text-sm shadow-sm sm:px-6",
          )}
        >
          <div className="space-y-1 wrap-anywhere">
            <h2 id="answer-to" className="text-base font-semibold text-primary">
              {latest.answer.question}
            </h2>
            <OnlyIn parts={latest.answer.askedOf} className="text-xs text-muted-foreground" />
          </div>
          <Answer answer={latest.answer} problem={latest.problem} />
          {!latest.answer.covered && latest.answer.filtered && (
            <Button
              className={TAP}
              onClick={() => void ask({ question: latest.answer.question, area: "", course: "" })}
            >
              Ask all my courses
            </Button>
          )}
        </section>
      )}

      <section aria-labelledby="recent-questions" className="space-y-3">
        <h2 id="recent-questions" className="text-base font-semibold text-primary">
          Recent questions
        </h2>
        <DataTableCard>
          <DataTable>
            <DataTableHeader>
              <DataTableHead>Question</DataTableHead>
              <DataTableHead className="hidden md:table-cell">Asked on</DataTableHead>
              <DataTableHead className="hidden md:table-cell">Answer</DataTableHead>
            </DataTableHeader>
            <tbody>
              {recent.map((q) => (
                <RecentRow key={q.id} asked={q} off={off} onAskAgain={() => askAgain(q)} />
              ))}
              {recent.length === 0 && (
                <DataTableEmpty colSpan={3}>
                  No questions yet. Each one you ask is kept here with its answer.
                </DataTableEmpty>
              )}
            </tbody>
          </DataTable>
        </DataTableCard>
      </section>
    </div>
  )
}

function OnlyIn({ parts, className }: { parts: string[]; className?: string }) {
  return parts.length > 0 && <p className={className}>Only in: {parts.join(", ")}</p>
}

/** Everything but the question. `problem` is the route's, with a new answer: it says all that went wrong with it. */
function Answer({ answer, problem = null }: { answer: QuestionView; problem?: string | null }) {
  const { covered, filtered, points, leftOut, notChecked, unreadFiles, onGapList } = answer
  const trouble = problem ?? (notChecked > 0 ? PART_NOT_CHECKED : null)
  return (
    <>
      {covered ? (
        <PointList points={points} />
      ) : (
        <p className="text-base">
          {filtered ? "Nothing in the part you chose covers this." : "Your courses don't cover this."} Nothing was
          guessed.
        </p>
      )}
      {onGapList && (
        <p>
          It is on your{" "}
          <Link href="/admin/study/gaps" className="underline underline-offset-2 hover:text-primary max-md:py-3">
            gap list
          </Link>
          .
        </p>
      )}
      {trouble && <p>{trouble}</p>}
      {unreadFiles > 0 && <p>{unreadNote(unreadFiles)}</p>}
      {leftOut > 0 && <p className="text-xs text-muted-foreground">{leftOutNote(leftOut)}</p>}
    </>
  )
}

/** One question asked before. It opens to the answer that was kept. */
function RecentRow({ asked, off, onAskAgain }: { asked: RecentQuestion; off: boolean; onAskAgain: () => void }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const details = useId()
  const badge = (
    <DataTableBadge tone={asked.covered ? "success" : "neutral"}>
      {asked.covered ? "Answered" : "Not covered"}
    </DataTableBadge>
  )
  return (
    <>
      <DataTableRow className={cn(open && "border-b-0")}>
        <DataTableCell className="wrap-anywhere">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? details : undefined}
            onClick={() => setOpen(!open)}
            className="flex min-h-11 w-full items-center gap-2 rounded-md text-left font-medium text-primary hover:underline md:min-h-0"
          >
            <ChevronRight
              className={cn("size-4 shrink-0 transition-transform", open && "rotate-90")}
              aria-hidden="true"
            />
            {/* Whole on a phone: there it is the only thing on its line (audit A1). */}
            <span className={cn(!open && "md:line-clamp-2")}>{asked.question}</span>
          </button>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-xs text-muted-foreground">
            <OnlyIn parts={asked.askedOf} />
            {asked.timesAsked > 1 && <p>Asked {asked.timesAsked} times</p>}
            <p className="md:hidden">{asked.askedOn}</p>
            <div className="md:hidden">{badge}</div>
          </div>
        </DataTableCell>
        <DataTableCell muted className="hidden whitespace-nowrap md:table-cell">
          {asked.askedOn}
        </DataTableCell>
        <DataTableCell className="hidden whitespace-nowrap md:table-cell">{badge}</DataTableCell>
      </DataTableRow>
      {open && (
        <DataTableRow id={details} className="hover:bg-transparent">
          <DataTableCell colSpan={3} className="space-y-4 pt-1 pb-5 md:pl-10">
            <Answer answer={asked} />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" className={TAP} disabled={off} onClick={onAskAgain}>
                <RotateCcw /> Ask again
              </Button>
              <ConfirmDelete
                name="question"
                title="Delete this question?"
                description={`This deletes “${asked.question}” and its answer. If it is on your gap list, it goes from there too. This can't be undone.`}
                onConfirm={async () => {
                  if (await deleteQuestion(asked.id)) toast.success(QUESTION_DELETED)
                  else toast.info(QUESTION_GONE)
                  router.refresh()
                }}
                trigger={
                  <Button variant="outline" className={TAP}>
                    <Trash2 /> Delete
                  </Button>
                }
              />
            </div>
          </DataTableCell>
        </DataTableRow>
      )}
    </>
  )
}
