"use client"

// components/admin/study/SearchPanel.tsx — the search page: the box with his words in it, and the places in his courses
// that match them. It comes with nothing from the server: it searches for what this tab keeps, also when he comes back
// from a result, and then goes to that one.
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { LoaderCircle, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DataTableCard } from "@/components/ui/data-table"
import { PointPicture } from "@/components/admin/study/Points"
import { SearchBox } from "@/components/admin/study/SearchBox"
import { GENERIC_ERROR, STUDY_API, messageOf, statusOf, studyApi } from "@/components/admin/study/study-api"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import { SEARCH_MIN, type SearchAnswer, type SearchResult } from "@/lib/study/search"
import { keepSearch, keptSearch } from "@/lib/study/search-handover"
import { cn } from "@/lib/utils"

/** 44 px high on a phone. */
const LINK = "inline-flex min-h-11 items-center underline-offset-2 md:min-h-0"
const linkId = (result: string) => `result-${result}`

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

function foundLine({ courses }: SearchAnswer): string {
  if (!courses.length)
    return "Nothing in your courses matches this. Check the spelling, try another word, or ask it as a question."
  const places = courses.reduce((n, c) => n + c.results.length, 0)
  return `${count(places, "place")} in ${count(courses.length, "course")}`
}

const unreadNote = (files: number) =>
  files === 1
    ? "1 of your files has not been read yet, so it was not searched."
    : `${files} of your files have not been read yet, so they were not searched.`

export function SearchPanel() {
  const box = useRef<HTMLInputElement>(null)
  // Not `busy`: that is not set yet when a second press comes right after the first.
  const onItsWay = useRef(false)
  const [words, setWords] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [found, setFound] = useState<SearchAnswer | null>(null)

  /** `opened`: the result to go to. */
  async function search(words: string, opened?: string) {
    if (onItsWay.current) return
    onItsWay.current = true
    keepSearch({ words, opened })
    setWords(words)
    setBusy(true)
    setProblem(null)
    setFound(null)
    // Puts a phone's keyboard away, which would cover the results.
    box.current?.blur()
    try {
      const answer = await studyApi<SearchAnswer | null>(`${STUDY_API}/search`, "POST", { words })
      // It broke off half way, which studyApi gives as nothing.
      if (!answer) throw new Error(GENERIC_ERROR)
      setFound(answer)
    } catch (err) {
      // Without a status there was no whole answer, and the browser's own words for that help nobody.
      setProblem(statusOf(err) ? messageOf(err) : GENERIC_ERROR)
    } finally {
      onItsWay.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    const kept = keptSearch()
    if (kept) void search(kept.words, kept.opened)
    else box.current?.focus()
  }, [])

  useEffect(() => {
    const opened = found && keptSearch()?.opened
    const link = opened && document.getElementById(linkId(opened))
    if (!link) return
    link.focus({ preventScroll: true })
    link.scrollIntoView({ block: "center" })
  }, [found])

  return (
    <div className="space-y-6">
      <SearchBox ref={box} words={words} busy={busy} onChange={setWords} onSearch={() => void search(words)} />

      {problem && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-error/10 px-4 py-3 text-sm">
          <p role="alert">{problem}</p>
          <Button
            variant="outline"
            className={TAP}
            disabled={words.trim().length < SEARCH_MIN}
            onClick={() => void search(words, keptSearch()?.opened)}
          >
            <RotateCcw /> Try again
          </Button>
        </div>
      )}

      <div className={cn("text-sm", !busy && !found && "sr-only")}>
        {/* Always on the page: a screen reader only says what changes in it. */}
        <p
          role="status"
          className={cn(
            busy && "flex items-center gap-2 rounded-lg bg-white px-4 py-3 shadow-sm ring-1 ring-border",
            found && "text-base",
          )}
        >
          {busy && <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden="true" />}
          {busy ? "Searching your courses" : found && foundLine(found)}
        </p>
        {found?.courses.length === 0 && (
          <Link href="/admin/study/ask" className={cn(LINK, "font-medium text-primary underline")}>
            Ask a question
          </Link>
        )}
        {found && found.unreadFiles > 0 && (
          <p className="mt-1 text-muted-foreground">{unreadNote(found.unreadFiles)}</p>
        )}
      </div>

      {found?.courses.map((c) => (
        <section key={c.id} aria-labelledby={`course-${c.id}`} className="space-y-3">
          <h2 id={`course-${c.id}`} className="text-base font-semibold wrap-anywhere text-primary">
            <Link href={`/admin/study/courses/${c.id}`} className={cn(LINK, "hover:underline")}>
              {c.title}
            </Link>
          </h2>
          <DataTableCard>
            <ul role="list" className="divide-y divide-border">
              {c.results.map((r) => (
                <ResultRow key={r.id} result={r} />
              ))}
            </ul>
          </DataTableCard>
        </section>
      ))}
    </div>
  )
}

function ResultRow({ result: { id, words, ...source } }: { result: SearchResult }) {
  return (
    <li
      className="@container p-4 text-sm"
      // Here, because the enlarged picture has a link to the source too, and a press on that one also comes by here.
      onClick={(e) => {
        const kept = keptSearch()
        if (kept && (e.target as Element).closest("a")) keepSearch({ ...kept, opened: id })
      }}
    >
      <div className="flex flex-col gap-3 @md:flex-row @md:gap-4">
        {source.pictureUrl && (
          <PointPicture source={source} url={source.pictureUrl} texts={[words.map((w) => w.text).join("")]} />
        )}
        <div className="min-w-0 flex-1 wrap-anywhere">
          <Link id={linkId(id)} href={source.href} className={cn(LINK, "font-medium text-primary underline")}>
            {source.label}
          </Link>
          <p className="md:mt-1">
            {words.map(({ text, marked }, i) =>
              marked ? (
                <mark key={i} className="rounded-sm bg-accent/25 font-semibold text-inherit">
                  {text}
                </mark>
              ) : (
                text
              ),
            )}
          </p>
        </div>
      </div>
    </li>
  )
}
