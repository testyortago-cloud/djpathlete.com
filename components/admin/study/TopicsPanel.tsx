"use client"

// components/admin/study/TopicsPanel.tsx — the Topics page's list, by body area: suggesting topics from the courses (a
// box asks first), keeping or removing each, and typing one in.
import { useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Check, ChevronRight, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react"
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
  DataTableToolbar,
} from "@/components/ui/data-table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { CostDialog } from "@/components/admin/study/CostDialog"
import { ConfirmDelete } from "@/components/admin/study/inline-controls"
import { useNextRow } from "@/components/admin/study/next-row"
import { TopicBadges } from "@/components/admin/study/StateBadges"
import { STUDY_API, messageOf, refreshAfter, studyApi } from "@/components/admin/study/study-api"
import { SELECT, TAP, useRefreshWhile } from "@/components/admin/study/WriteUpPanel"
import type { BodyArea } from "@/lib/study/body-areas"
import { GENERAL, coursesLine, topicAreas, type TopicView } from "@/lib/study/topic-view"
import { TOPIC_TITLE_MAX } from "@/lib/study/topics"
import { cn } from "@/lib/utils"

const TOPICS_API = `${STUDY_API}/topics`

/** A topic he removed, with how tall its row was. */
type Removed = TopicView & { height?: number }

export function TopicsPanel({
  topics,
  areas,
  anyRead,
}: {
  /** In the order they are shown. */
  topics: TopicView[]
  /** Every one the business has. */
  areas: BodyArea[]
  /** False when no file has been read yet, so there is nothing to suggest from. */
  anyRead: boolean
}) {
  const router = useRouter()
  const [filter, setFilter] = useState("")
  const filterBox = useRef<HTMLSelectElement>(null)
  const toNextRow = useNextRow(filterBox)
  const [asking, setAsking] = useState(false)
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [nothingNew, setNothingNew] = useState(false)
  /** Removed since he opened the page. Each leaves its line in its place, so that no other row moves under his finger. */
  const [removed, setRemoved] = useState<Removed[]>([])

  useRefreshWhile(topics.some((t) => t.page === "writing"))

  const isRemoved = (t: TopicView) => removed.some((r) => r.id === t.id)
  const lines: Removed[] = [...topics.filter((t) => !isRemoved(t)), ...removed].sort((a, b) =>
    a.title.localeCompare(b.title),
  )
  const groups = topicAreas(areas)
    .filter(({ area }) => !filter || filter === (area ?? GENERAL))
    .map(({ area, label }) => ({ area, label, own: lines.filter((t) => t.area === area) }))
    .filter((g) => g.own.length > 0)

  function suggested(answer: { added: number; problem: string | null } | null, refused: string | null) {
    setAsking(false)
    setProblem(refused ?? answer?.problem ?? null)
    if (answer?.added) toast.success(`${answer.added} new ${answer.added === 1 ? "topic" : "topics"} suggested`)
    setNothingNew(answer !== null && !answer.added && !answer.problem)
    setRemoved([])
    void refreshAfter(router)
  }

  return (
    <div className="space-y-4">
      {/* Both always on the page: a screen reader only says what changes in one, not one that appears with its words. */}
      <div
        className={
          problem
            ? "flex flex-wrap items-center justify-between gap-3 rounded-lg bg-error/10 px-4 py-3 text-sm"
            : "sr-only"
        }
      >
        <p role="alert">{problem}</p>
        {problem && (
          <Button variant="outline" className={TAP} onClick={() => setAsking(true)}>
            <RotateCcw /> Try again
          </Button>
        )}
      </div>

      <p
        role="status"
        className={nothingNew ? "rounded-lg bg-white px-4 py-3 text-sm shadow-sm ring-1 ring-border" : "sr-only"}
      >
        {nothingNew && "There is nothing new to suggest from your courses."}
      </p>

      <DataTableCard>
        <DataTableToolbar className="sm:flex-wrap sm:items-center sm:justify-between">
          <select
            ref={filterBox}
            aria-label="Show one body area"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className={SELECT}
          >
            <option value="">All body areas</option>
            {topicAreas(areas).map(({ area, label }) => (
              <option key={area ?? GENERAL} value={area ?? GENERAL}>
                {label}
              </option>
            ))}
          </select>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="outline" className={TAP} onClick={() => setAdding(true)}>
              <Plus /> Add a topic
            </Button>
            <Button
              className={TAP}
              disabled={!anyRead}
              aria-describedby={anyRead ? undefined : "nothing-read"}
              onClick={() => setAsking(true)}
            >
              <Sparkles /> Suggest topics
            </Button>
          </div>
          {!anyRead && (
            <p id="nothing-read" className="text-sm text-muted-foreground sm:basis-full sm:text-right">
              Topics are suggested from your files, and none have been read yet. On the Courses tab, open a course to
              see how its files are doing.
            </p>
          )}
        </DataTableToolbar>

        {/* Widths that do not follow the words: a topic he removes could make the row of another one a line taller. */}
        <DataTable className="md:table-fixed">
          <DataTableHeader>
            <DataTableHead className="md:w-3/10">Topic</DataTableHead>
            <DataTableHead className="hidden md:table-cell">Courses</DataTableHead>
            <DataTableHead align="right" className="md:w-66">
              <span className="sr-only">Keep or remove</span>
            </DataTableHead>
          </DataTableHeader>
          {groups.map(({ area, label, own }) => (
            <tbody key={area ?? GENERAL} className="border-b border-border last:border-b-0">
              <tr className="border-b border-border bg-surface">
                <th scope="rowgroup" colSpan={3} className="px-4 py-2 text-left font-semibold text-primary">
                  {label}
                </th>
              </tr>
              {own.map((t) =>
                isRemoved(t) ? (
                  <RemovedRow key={`${t.id}-removed`} topic={t} />
                ) : (
                  <TopicRow
                    key={t.id}
                    topic={t}
                    toNextRow={toNextRow}
                    onRemoved={(height) => setRemoved((prev) => [...prev, { ...t, height }])}
                  />
                ),
              )}
            </tbody>
          ))}
          {groups.length === 0 && (
            <tbody>
              <DataTableEmpty colSpan={3}>
                {topics.length > 0
                  ? "No topics for this body area yet."
                  : anyRead
                    ? "No topics yet. Press Suggest topics to find them in your courses, or add your own."
                    : "No topics yet. Once a course's files have been read, they can be suggested from it. You can add your own now."}
              </DataTableEmpty>
            </tbody>
          )}
        </DataTable>
      </DataTableCard>

      {asking && (
        <CostDialog
          title="Suggest topics"
          costUrl={`${TOPICS_API}/suggest`}
          url={`${TOPICS_API}/suggest`}
          waiting="Reading your courses. This can take a minute or two."
          onClose={() => setAsking(false)}
          onDone={suggested}
        />
      )}
      {adding && <AddTopic areas={areas} onAdded={() => setRemoved([])} onClose={() => setAdding(false)} />}
    </div>
  )
}

/** Where a topic was: as tall as it was, with nothing to press. */
function RemovedRow({ topic }: { topic: Removed }) {
  // With no course the words are about a page that will not come.
  const courses = topic.courses.length > 0 && coursesLine(topic)
  return (
    <DataTableRow className="text-muted-foreground" style={{ height: topic.height }}>
      <DataTableCell muted className="wrap-anywhere">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="inline-flex min-h-11 items-center line-through md:min-h-0">{topic.title}</span>
          <DataTableBadge>Removed</DataTableBadge>
        </div>
        <p className="mt-1 text-xs md:hidden">{courses}</p>
      </DataTableCell>
      <DataTableCell muted className="hidden wrap-anywhere md:table-cell">
        {courses}
      </DataTableCell>
      <DataTableCell />
    </DataTableRow>
  )
}

function TopicRow({
  topic,
  toNextRow,
  onRemoved,
}: {
  topic: TopicView
  toNextRow: ReturnType<typeof useNextRow>
  /** With how tall its row was. */
  onRemoved: (height?: number) => void
}) {
  const router = useRouter()
  const keepButton = useRef<HTMLButtonElement>(null)
  const removeButton = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  /** How tall the row was when he pressed Keep. Until he opens the page again it stays so, and nothing in it grows. */
  const [held, setHeld] = useState<number>()
  const keptNow = topic.kept && held !== undefined
  const url = `${TOPICS_API}/${topic.id}`
  const page = `/admin/study/topics/${topic.id}`
  const courses = coursesLine(topic)

  async function change(method: "PATCH" | "DELETE", body?: object) {
    toNextRow(method === "PATCH" ? keepButton.current : removeButton.current)
    const height = removeButton.current?.closest("tr")?.offsetHeight
    setBusy(true)
    try {
      await studyApi(url, method, body)
      toast.success(method === "PATCH" ? "Topic kept" : "Topic removed")
      if (method === "PATCH") setHeld(height)
      else onRemoved(height)
      router.refresh()
    } catch (err) {
      toast.error(messageOf(err))
    } finally {
      setBusy(false)
    }
  }
  const remove = (onClick?: () => void) => (
    <Button
      ref={removeButton}
      name="remove"
      variant="outline"
      className={TAP}
      disabled={busy}
      aria-label={`Remove ${topic.title}`}
      onClick={onClick}
    >
      <Trash2 /> Remove
    </Button>
  )

  return (
    <DataTableRow className={cn(!topic.kept && "bg-accent/5")} style={{ height: keptNow ? held : undefined }}>
      <DataTableCell className="wrap-anywhere">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={page}
            className={cn(
              "inline-flex min-h-11 items-center underline-offset-2 hover:underline md:min-h-0",
              topic.kept && !keptNow ? "font-semibold text-primary" : "text-foreground",
            )}
          >
            {topic.title}
          </Link>
          {keptNow ? <DataTableBadge tone="success">Kept</DataTableBadge> : <TopicBadges topic={topic} />}
        </div>
        <p className="mt-1 text-xs text-muted-foreground md:hidden">{courses}</p>
      </DataTableCell>
      <DataTableCell muted className="hidden wrap-anywhere md:table-cell">
        {courses}
      </DataTableCell>
      <DataTableCell align="right">
        <div className="flex items-center justify-end gap-1">
          <div className="flex flex-col justify-end gap-2 md:flex-row">
            {topic.kept ? (
              <>
                {/* The room of the Keep button he pressed, above Remove on a phone: Remove stays where it was. */}
                {keptNow && <span className="h-11 md:hidden" />}
                <ConfirmDelete
                  name={topic.title}
                  title={`Remove "${topic.title}"?`}
                  description={
                    !topic.typed
                      ? "This takes it off your list, and it will not be suggested again. To bring it back, add it by name."
                      : topic.page === "none" || topic.page === "failed"
                        ? "This takes it off your list. You can add it again."
                        : // removeStudyTopic deletes a typed topic's row, and its page and flags go with it.
                          "This takes it off your list. Its page is deleted too, with every line you flagged as wrong. If you add the topic again, its page has to be made again."
                  }
                  action="Remove"
                  onConfirm={() => change("DELETE")}
                  trigger={remove()}
                />
              </>
            ) : (
              <>
                <Button
                  ref={keepButton}
                  name="keep"
                  className={TAP}
                  disabled={busy}
                  aria-label={`Keep ${topic.title}`}
                  onClick={() => void change("PATCH", { status: "kept" })}
                >
                  <Check /> Keep
                </Button>
                {remove(() => void change("DELETE"))}
              </>
            )}
          </div>
          {/* The name again, for a finger or a mouse: one link is enough for a screen reader and for Tab. */}
          <Link
            href={page}
            tabIndex={-1}
            aria-hidden="true"
            className="-mr-3 grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-surface hover:text-primary md:size-9"
          >
            <ChevronRight className="size-4" />
          </Link>
        </div>
      </DataTableCell>
    </DataTableRow>
  )
}

/** Mounted only while open, so it always starts empty. */
function AddTopic({ areas, onAdded, onClose }: { areas: BodyArea[]; onAdded: () => void; onClose: () => void }) {
  const router = useRouter()
  const [title, setTitle] = useState("")
  const [area, setArea] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    setProblem(null)
    try {
      const { restored } = await studyApi<{ restored: boolean }>(TOPICS_API, "POST", { title, body_area: area || null })
      toast.success(restored ? "You removed this before. It is back in your list." : "Topic added")
      onAdded()
      router.refresh()
      onClose()
    } catch (err) {
      setProblem(messageOf(err))
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <DialogHeader>
            <DialogTitle>Add a topic</DialogTitle>
            <DialogDescription>An injury, a condition, a test or a method you want to look up.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="topic-title">Topic</Label>
            <Input
              id="topic-title"
              className={TAP}
              autoFocus
              required
              maxLength={TOPIC_TITLE_MAX}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="topic-area">Body area (optional)</Label>
            <select
              id="topic-area"
              value={area}
              onChange={(e) => setArea(e.target.value)}
              className={cn(SELECT, "w-full")}
            >
              <option value="">General</option>
              {areas.map((a) => (
                <option key={a.code} value={a.code}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>
          <p role="alert" className={problem ? "rounded-lg bg-error/10 px-4 py-3 text-sm" : "sr-only"}>
            {problem}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" className={TAP} disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className={TAP} disabled={saving || !title.trim()}>
              Add topic
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
