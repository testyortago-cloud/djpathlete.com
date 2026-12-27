"use client"

// components/admin/study/Arrange.tsx — the organize pages: his courses in folders, or the files of one course in modules.
// He moves things himself, or lets Study suggest it. Nothing is saved before "Save", and after it there is an Undo.
import { useEffect, useState, type ComponentProps } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2, RefreshCw, Save, Sparkles } from "lucide-react"
import { ArrangeBoard } from "@/components/admin/study/ArrangeBoard"
import { STUDY_API, messageOf, refreshAfter, statusOf, studyApi } from "@/components/admin/study/study-api"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import { Button } from "@/components/ui/button"
import { looseIn, toArrangement, withSuggestion, type Board, type BoardItem, type Suggestion } from "@/lib/study/board"
import { cn } from "@/lib/utils"

/** `left`: what is still loose, with how many. */
const WORDS = {
  courses: {
    group: "folder",
    none: "Not in a folder",
    item: "course",
    left: (n: string) => `Sort the ${n} not in a folder`,
  },
  files: {
    group: "module",
    none: "Not in a module",
    item: "file",
    left: (n: string) => `Sort the ${n} not in a module`,
  },
} as const

/**
 * Starts over when what is saved is not what it started from: he went to another business, or pressed Undo of the time
 * before, or something was changed in another tab. Saving what is on the screen then would undo that.
 */
export function Arrange(props: ComponentProps<typeof Arranging>) {
  return <Arranging key={JSON.stringify(props.start)} {...props} />
}

function Arranging({
  courseId,
  items,
  start,
  back,
}: {
  /** The course whose files these are. None for the courses themselves. */
  courseId?: string
  items: BoardItem[]
  /** As it is saved now. */
  start: Board
  /** The page he came from, where he goes after saving. */
  back: string
}) {
  const router = useRouter()
  const words = WORDS[courseId ? "files" : "courses"]
  const [board, setBoard] = useState(start)
  const [busy, setBusy] = useState<"suggest" | "save" | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  /** It was not saved because something else was, since this page was opened. */
  const [old, setOld] = useState(false)
  const [done, setDone] = useState<string | null>(null)

  const url = courseId ? `${STUDY_API}/courses/${courseId}/organize` : `${STUDY_API}/organize`
  const before = toArrangement(start, items)
  const now = toArrangement(board, items)
  const changed = JSON.stringify(now) !== JSON.stringify(before)
  const loose = looseIn(board, items)
  const count = (n: number) => `${n} ${words.item}${n === 1 ? "" : "s"}`

  useEffect(() => {
    if (!changed) return
    const stay = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = "" // older browsers ask only when this is set
    }
    window.addEventListener("beforeunload", stay)
    return () => window.removeEventListener("beforeunload", stay)
  }, [changed])

  /** `anew`: of everything, as if there were no groups. Otherwise only of what is in none, into what is there. */
  async function suggest(anew: boolean) {
    const ids = (anew ? items : loose).map((i) => i.id)
    const there = board.groups.filter((g) => g.title.trim() && (!anew || g.stays)).map((g) => g.title.trim())
    setBusy("suggest")
    setProblem(null)
    setDone(null)
    try {
      const said = await studyApi<Suggestion>(`${STUDY_API}/organize/suggest`, "POST", {
        ...(courseId ? { kind: "files", course_id: courseId } : { kind: "courses" }),
        groups: there,
        items: ids,
      })
      const next = withSuggestion(board, ids, said, anew)
      const left = ids.filter((id) => !next.place[id]).length
      setBoard(next)
      setDone(
        left === ids.length
          ? `Study found no ${words.group} for ${ids.length === 1 ? "it" : "them"}. You can move ${ids.length === 1 ? "it" : "them"} yourself.`
          : `${count(ids.length - left)} sorted${left ? `, ${left} left for you` : ""}. Change what you like. Nothing is saved until you press Save.`,
      )
    } catch (err) {
      setProblem(messageOf(err))
    } finally {
      setBusy(null)
    }
  }

  async function save() {
    if (now.groups.some((g) => !g.title)) return setProblem(`Give every ${words.group} a name first.`)
    setBusy("save")
    setProblem(null)
    setOld(false)
    try {
      await studyApi(url, "PUT", { ...now, was: before })
    } catch (err) {
      setProblem(messageOf(err))
      setOld(statusOf(err) === 409)
      setBusy(null)
      return
    }
    toast.success("Saved", { duration: 10_000, action: { label: "Undo", onClick: () => void undo() } })
    router.push(back)
    // The page he goes back to may be in the router's cache (staleTimes.dynamic), as it was before.
    router.refresh()
  }

  async function undo() {
    try {
      await studyApi(url, "PUT", { ...before, was: now })
      toast.success("It is as it was before")
      void refreshAfter(router)
    } catch (err) {
      toast.error(statusOf(err) === 409 ? "Something was changed after that, so it can't be undone." : messageOf(err))
    }
  }

  const anySorted = loose.length < items.length
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          {anySorted && loose.length > 0 && (
            <Button className={TAP} disabled={!!busy} onClick={() => void suggest(false)}>
              <Sparkles /> {words.left(count(loose.length))}
            </Button>
          )}
          <Button
            variant={anySorted ? "outline" : "default"}
            className={TAP}
            disabled={!!busy}
            onClick={() => void suggest(true)}
          >
            <Sparkles /> {anySorted ? "Sort everything again" : `Suggest ${words.group}s for me`}
          </Button>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          Study puts {courseId ? "files" : "courses"} about the same subject together. It costs less than $0.01.
        </p>
      </div>

      {/* Both always on the page: a screen reader only says what changes in one. */}
      <p role="alert" className={problem ? "rounded-lg bg-error/10 px-4 py-3 text-sm" : "sr-only"}>
        {problem}
      </p>
      {old && (
        <Button variant="outline" className={TAP} disabled={!!busy} onClick={() => void refreshAfter(router)}>
          <RefreshCw /> Show it as it is now
        </Button>
      )}
      <p
        role="status"
        className={
          busy === "suggest" || done
            ? "flex items-center gap-2 rounded-lg bg-white px-4 py-3 text-sm shadow-sm ring-1 ring-border"
            : "sr-only"
        }
      >
        {busy === "suggest" ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Looking at your{" "}
            {courseId ? "files" : "courses"}…
          </>
        ) : (
          done
        )}
      </p>

      <div inert={!!busy} className={cn(busy && "opacity-60")}>
        <ArrangeBoard board={board} items={items} words={words} onChange={setBoard} />
      </div>

      {/* On the left: the Messages button floats over the right corner. */}
      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t border-border bg-background px-4 py-3">
        <Button className={TAP} disabled={!changed || !!busy} onClick={() => void save()}>
          <Save /> Save
        </Button>
        <Button variant="outline" className={TAP} disabled={busy === "save"} onClick={() => router.push(back)}>
          Cancel
        </Button>
        {!changed && <p className="text-sm text-muted-foreground">Nothing changed yet.</p>}
      </div>
    </div>
  )
}
