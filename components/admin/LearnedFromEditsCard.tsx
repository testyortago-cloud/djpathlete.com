import { GraduationCap, ArrowDown, ArrowUp, Lightbulb } from "lucide-react"
import {
  DataTableCard,
  DataTable,
  DataTableHeader,
  DataTableHead,
  DataTableRow,
  DataTableCell,
  DataTableEmpty,
  DataTableBadge,
} from "@/components/ui/data-table"
import { BlockExerciseButton } from "@/components/admin/BlockExerciseButton"
import {
  EDIT_LEARNING_DAYS,
  type ExerciseEditCount,
  type ExerciseEditSummary,
  type LessonUse,
  type RecentEdit,
} from "@/lib/db/program-exercise-edits"
import {
  AVOID_MIN_PROGRAMS,
  BLOCK_MIN_PROGRAMS,
  PREFER_MIN_PROGRAMS,
  kindLabel,
  type LessonItem,
} from "@/lib/edit-lessons"

// The program builder's names for day_of_week 1..7.
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
}

function CountList({ title, items, tone }: { title: string; items: ExerciseEditCount[]; tone: "down" | "up" }) {
  const Icon = tone === "down" ? ArrowDown : ArrowUp
  return (
    <div className="flex-1 min-w-0 rounded-lg border border-border p-3">
      <p className="text-xs font-medium text-muted-foreground mb-2">{title}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li key={item.exercise_id} className="flex items-center gap-2 text-sm">
              <Icon className={`size-3.5 shrink-0 ${tone === "down" ? "text-destructive" : "text-success"}`} />
              <span className="truncate text-foreground">{item.name}</span>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {item.count} {item.count === 1 ? "time" : "times"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const MAX_BLOCK_OFFERS = 10

function names(items: LessonItem[], limit = 6): string {
  const shown = items.slice(0, limit).map((i) => i.name)
  return items.length > limit ? `${shown.join(", ")} and ${items.length - limit} more` : shown.join(", ")
}

/** What the generator has learned, in words. Mirrors the rules in lib/edit-lessons.ts. */
function Lessons({
  summary,
  blockable,
  blocked,
}: {
  summary: ExerciseEditSummary
  blockable: LessonItem[]
  blocked: ReadonlySet<string>
}) {
  const { prefer, tendencies } = summary.lessons
  // A blocked exercise is never picked at all, so "avoids when it can" would understate it.
  const avoid = summary.lessons.avoid.filter((item) => !blocked.has(item.exercise_id))
  const takesOut = tendencies.filter((t) => t.direction === "takes_out").map((t) => kindLabel(t.kind))
  const putsIn = tendencies.filter((t) => t.direction === "puts_in").map((t) => kindLabel(t.kind))
  const nothing = avoid.length === 0 && prefer.length === 0 && tendencies.length === 0
  return (
    <div className="mx-4 mt-4 rounded-lg border border-primary/20 bg-primary/5 p-3">
      <div className="flex items-center gap-2 mb-2">
        <Lightbulb className="size-4 text-primary" />
        <p className="text-sm font-medium text-primary">What the AI has learned</p>
      </div>
      {nothing ? (
        <p className="text-sm text-muted-foreground">
          Nothing yet. The AI learns an exercise once you take it out of {AVOID_MIN_PROGRAMS} programs, or put it into{" "}
          {PREFER_MIN_PROGRAMS}.
        </p>
      ) : (
        <ul className="space-y-1.5 text-sm text-foreground">
          {avoid.length > 0 && (
            <li>
              <span className="font-medium">Avoids when it can ({avoid.length}):</span> {names(avoid)}. You took each
              out of {AVOID_MIN_PROGRAMS} or more programs.
            </li>
          )}
          {prefer.length > 0 && (
            <li>
              <span className="font-medium">Picks first when it fits ({prefer.length}):</span> {names(prefer)}. You put
              each into {PREFER_MIN_PROGRAMS} or more programs.
            </li>
          )}
          {takesOut.length > 0 && (
            <li>
              <span className="font-medium">Uses less:</span> {takesOut.join(", ")}. You take these out far more than
              you put them in.
            </li>
          )}
          {putsIn.length > 0 && (
            <li>
              <span className="font-medium">Uses more:</span> {putsIn.join(", ")}. You put these in far more than you
              take them out.
            </li>
          )}
        </ul>
      )}
      {blockable.length > 0 && (
        <div className="mt-3 border-t border-primary/15 pt-3">
          <p className="text-xs text-muted-foreground mb-2">
            You took {blockable.length === 1 ? "this exercise" : "these exercises"} out of {BLOCK_MIN_PROGRAMS} or more
            programs. Block one and the AI never picks it again.
          </p>
          <ul className="space-y-1.5">
            {blockable.slice(0, MAX_BLOCK_OFFERS).map((item) => (
              <li key={item.exercise_id} className="flex items-center gap-2 text-sm">
                <span className="truncate text-foreground">{item.name}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">out of {item.programs} programs</span>
                <BlockExerciseButton exerciseId={item.exercise_id} name={item.name} />
              </li>
            ))}
          </ul>
          {blockable.length > MAX_BLOCK_OFFERS && (
            <p className="mt-2 text-xs text-muted-foreground">
              And {blockable.length - MAX_BLOCK_OFFERS} more. Block these and the next ones show.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function ChangeBadge({ row }: { row: RecentEdit }) {
  if (row.source === "clear_day") return <DataTableBadge tone="warning">Cleared day</DataTableBadge>
  if (row.source === "delete_week") return <DataTableBadge tone="neutral">Deleted week</DataTableBadge>
  if (row.action === "changed") return <DataTableBadge tone="info">Changed</DataTableBadge>
  if (row.action === "removed") return <DataTableBadge tone="danger">Took out</DataTableBadge>
  return <DataTableBadge tone="success">Put in</DataTableBadge>
}

const EQUIPMENT_SOURCES: Record<string, string> = {
  profile: "Client's profile",
  coach_default: "Your default equipment",
  override: "Set for that program",
  instructions: "From your instructions",
  unknown: "No client chosen",
}

/**
 * The exercise change log, what the generator learned from it, and what each new program did with that
 * (functions/src/ai/edit-learning.ts reads the same rows and window, and applies the same rules).
 */
export function LearnedFromEditsCard({
  summary,
  uses,
  blockedIds,
}: {
  summary: ExerciseEditSummary
  /** What the latest generated programs did with the lessons, newest first. */
  uses: LessonUse[]
  /** Exercises this coach has already blocked for every client. */
  blockedIds: string[]
}) {
  const blocked = new Set(blockedIds)
  const blockable = summary.lessons.blockSuggestions.filter((item) => !blocked.has(item.exercise_id))
  return (
    <DataTableCard>
      <div className="px-4 py-3 border-b border-border">
        <div className="flex items-center gap-2">
          <GraduationCap className="size-4 text-primary" />
          <h2 className="text-sm font-medium text-primary">Learned from your edits</h2>
          <span className="text-xs text-muted-foreground">(last {EDIT_LEARNING_DAYS} days)</span>
        </div>
        <p className="text-xs text-muted-foreground mt-1 max-w-3xl">
          Every change you make to an AI program is recorded here: an exercise you take out or put in, sets and reps you
          change, a day you clear. The AI reads this each time it builds a program. To rule an exercise out completely,
          block it.
        </p>
        <p className="text-xs text-muted-foreground mt-1 max-w-3xl">
          For each program the AI counts the edits you made for athletes at that client&apos;s level. An exercise you
          took out for an advanced athlete can still be picked for a beginner. Put an exercise back into a program and
          the AI stops avoiding it for athletes at that level.
        </p>
      </div>

      <Lessons summary={summary} blockable={blockable} blocked={blocked} />

      <div className="grid grid-cols-2 gap-3 px-4 pt-4">
        <div className="rounded-lg bg-surface/50 p-3">
          <p className="text-xs text-muted-foreground">AI picks you took out</p>
          <p className="text-2xl font-semibold text-primary">{summary.removed}</p>
        </div>
        <div className="rounded-lg bg-surface/50 p-3">
          <p className="text-xs text-muted-foreground">Exercises you put in</p>
          <p className="text-2xl font-semibold text-primary">{summary.added}</p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 p-4">
        <CountList title="You often take out (ranked lower)" items={summary.topRemoved} tone="down" />
        <CountList title="You often put in (ranked higher)" items={summary.topAdded} tone="up" />
      </div>

      <p className="px-4 pb-2 text-xs font-medium text-muted-foreground">Used in your latest programs</p>
      <DataTable>
        <DataTableHeader>
          <DataTableHead>Date</DataTableHead>
          <DataTableHead>Program</DataTableHead>
          <DataTableHead>Lessons it had</DataTableHead>
          <DataTableHead>What it did</DataTableHead>
          <DataTableHead>Equipment from</DataTableHead>
        </DataTableHeader>
        <tbody>
          {uses.length === 0 ? (
            <DataTableEmpty colSpan={5}>
              No program has used these lessons yet. The next program the AI builds for you shows here.
            </DataTableEmpty>
          ) : (
            uses.map((use, i) => (
              <DataTableRow key={`${use.created_at}-${i}`}>
                <DataTableCell muted>{formatDate(use.created_at)}</DataTableCell>
                <DataTableCell className="font-medium">{use.program ?? "Deleted program"}</DataTableCell>
                <DataTableCell muted>
                  {use.avoid_marked} to avoid · {use.prefer_marked} to pick first
                </DataTableCell>
                <DataTableCell muted>
                  Used {use.prefer_used} it should pick first
                  {use.avoid_used > 0 ? ` · still used ${use.avoid_used} it should avoid` : " · none it should avoid"}
                </DataTableCell>
                <DataTableCell muted>
                  {use.equipment_source ? (EQUIPMENT_SOURCES[use.equipment_source] ?? use.equipment_source) : "—"}
                </DataTableCell>
              </DataTableRow>
            ))
          )}
        </tbody>
      </DataTable>

      <p className="px-4 pt-4 pb-2 text-xs font-medium text-muted-foreground">Your latest changes</p>
      <DataTable>
        <DataTableHeader>
          <DataTableHead>Date</DataTableHead>
          <DataTableHead>Change</DataTableHead>
          <DataTableHead>Exercise</DataTableHead>
          <DataTableHead>Program</DataTableHead>
          <DataTableHead>Where</DataTableHead>
        </DataTableHeader>
        <tbody>
          {summary.recent.length === 0 ? (
            <DataTableEmpty colSpan={5}>
              No changes yet. Take an exercise out of an AI program, or add one, and it shows here.
            </DataTableEmpty>
          ) : (
            summary.recent.map((row, i) => (
              <DataTableRow key={`${row.created_at}-${i}`}>
                <DataTableCell muted>{formatDate(row.created_at)}</DataTableCell>
                <DataTableCell>
                  <ChangeBadge row={row} />
                </DataTableCell>
                <DataTableCell className="font-medium">
                  {row.exercise ?? `${row.count} AI ${row.count === 1 ? "pick" : "picks"}`}
                  {row.detail && <span className="block text-xs font-normal text-muted-foreground">{row.detail}</span>}
                </DataTableCell>
                <DataTableCell muted>{row.program ?? "Deleted program"}</DataTableCell>
                <DataTableCell muted>
                  {row.week_number ? `Week ${row.week_number}` : "—"}
                  {row.day_of_week ? ` · ${DAY_NAMES[row.day_of_week - 1] ?? `Day ${row.day_of_week}`}` : ""}
                </DataTableCell>
              </DataTableRow>
            ))
          )}
        </tbody>
      </DataTable>
    </DataTableCard>
  )
}
