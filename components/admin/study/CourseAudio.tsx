"use client"

// components/admin/study/CourseAudio.tsx — the finished audio on the Listen tab: a player, its chapters, and every word
// that is said with where it came from. Made for a phone: the browser's own player, and large buttons.
import { useEffect, useRef, useState } from "react"
import { Download, RotateCcw, RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SourceLinks } from "@/components/admin/study/SourceLinks"
import { MADE_AGAIN, type AudioBody } from "@/lib/study/audio-view"
import { formatLoomTime } from "@/lib/study/loom"
import { cn } from "@/lib/utils"

const SKIP_SECONDS = 15
const SPEEDS = [1, 1.25, 1.5]
/** A player stops a hair before or after the second it is sent to. */
const NEAR = 0.25
/** A second failure this soon after a fresh start is not an address that ran out. */
const RETRY_MS = 10_000

const NOT_LOADED = "The audio could not be loaded. Check your connection, then press play again."
/** A player does not say why it failed, so its address is asked. */
const whyFailed = (url: string) =>
  fetch(url, { method: "HEAD", redirect: "manual" }).then(
    (res) => (res.status === 409 ? MADE_AGAIN : NOT_LOADED),
    () => NOT_LOADED,
  )

const BIG = "h-11 px-4"
/**
 * On a phone the player and the two buttons he presses most stay in view under the bar at the top, while he scrolls through
 * the chapters and the words. Not the rest: with the phone on its side it would fill the screen. To stay that long they are
 * beside the words and not in a box with the chapters: `contents`. From lg up there is that box, and nothing stays.
 */
const BOX = "contents lg:flex lg:max-w-3xl lg:flex-wrap lg:items-center lg:gap-x-3 lg:gap-y-4"
const STAYS =
  "sticky top-16 z-10 -mx-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-white px-4 py-2 sm:-mx-6 sm:px-6 lg:contents"
/** What the keyboard goes to stops below what stays. Only while this tab is open: it is on the page with the others too. */
const BELOW = "@media (width < 64rem) { html:has([role=tabpanel]:not([hidden]) audio) { scroll-padding-top: 12rem } }"

export function CourseAudio({ courseTitle, audio }: { courseTitle: string; audio: AudioBody }) {
  const { url, seconds, chapters } = audio
  const player = useRef<HTMLAudioElement>(null)
  /** Where to go as soon as the sound is there: nothing is loaded before the first press. */
  const waiting = useRef<number | null>(null)
  const retriedAt = useRef(-Infinity)
  /** Null until it is first played or moved. */
  const [time, setTime] = useState<number | null>(null)
  const [speed, setSpeed] = useState(1)
  const [problem, setProblem] = useState<string | null>(null)
  const at = time === null ? -1 : chapters.reduce((last, c, i) => (c.start <= time + NEAR ? i : last), 0)
  const title = chapters[at]?.title

  useEffect(() => {
    if (title === undefined || !("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return
    navigator.mediaSession.metadata = new MediaMetadata({ title, artist: courseTitle })
  }, [title, courseTitle])

  function goTo(to: number) {
    const el = player.current
    if (!el) return
    const there = Math.min(seconds, Math.max(0, to))
    if (el.readyState === 0) waiting.current = there
    else el.currentTime = there
    setTime(there)
  }
  const play = () => {
    setProblem(null)
    // Refused when the browser wants a press on the player itself. Its own button is right there.
    player.current?.play()?.catch(() => {})
  }
  const skip = (by: number) => goTo((waiting.current ?? player.current?.currentTime ?? 0) + by)

  /**
   * The address works for 8 hours. One left paused for longer fails when it is played again, so it is asked for afresh,
   * once, from the same place.
   */
  function onError() {
    const el = player.current
    if (!el) return
    if (performance.now() - retriedAt.current < RETRY_MS) return void whyFailed(url).then(setProblem)
    retriedAt.current = performance.now()
    const wasPlaying = !el.paused
    waiting.current = waiting.current ?? time
    el.load()
    if (wasPlaying) play()
  }

  return (
    <>
      <style>{BELOW}</style>
      <div className={BOX}>
        <div className={STAYS}>
          <audio
            ref={player}
            controls
            preload="none"
            src={url}
            aria-label={courseTitle}
            className="min-w-0 basis-full sm:flex-1 lg:basis-full"
            onLoadedMetadata={(e) => {
              // Loading again puts the speed back to the default one.
              e.currentTarget.playbackRate = speed
              if (waiting.current !== null) e.currentTarget.currentTime = waiting.current
              waiting.current = null
            }}
            onTimeUpdate={(e) => {
              if (waiting.current === null && (time !== null || !e.currentTarget.paused))
                setTime(e.currentTarget.currentTime)
            }}
            onPlaying={() => setProblem(null)}
            onError={onError}
          />
          {problem && (
            <p role="alert" className="basis-full rounded-lg bg-error/10 px-4 py-3 max-lg:order-last">
              {problem}
            </p>
          )}
          <Button variant="outline" className={cn(BIG, "max-sm:flex-1")} onClick={() => skip(-SKIP_SECONDS)}>
            <RotateCcw aria-hidden="true" /> Back 15 s
          </Button>
          <Button variant="outline" className={cn(BIG, "max-sm:flex-1")} onClick={() => skip(SKIP_SECONDS)}>
            <RotateCw aria-hidden="true" /> Forward 15 s
          </Button>
        </div>
        <div className="mt-4 mb-6 flex flex-wrap items-center gap-3 lg:contents">
          <div
            role="group"
            aria-label="Speed"
            className="flex gap-1 rounded-lg bg-white p-1 shadow-sm ring-1 ring-border"
          >
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={s === speed}
                onClick={() => {
                  setSpeed(s)
                  if (player.current) player.current.playbackRate = s
                }}
                className={cn(
                  "h-11 min-w-14 rounded-md px-3 font-semibold tabular-nums",
                  s === speed
                    ? "bg-primary text-white shadow-sm"
                    : "text-muted-foreground hover:bg-primary/10 hover:text-primary",
                )}
              >
                {s}×
              </button>
            ))}
          </div>
          <Button asChild variant="outline" className={BIG}>
            <a
              href={`${url}&download=1`}
              download
              onClick={() => void whyFailed(url).then((why) => why === MADE_AGAIN && setProblem(why))}
            >
              <Download aria-hidden="true" /> Download
            </a>
          </Button>
        </div>

        <nav aria-label="Chapters" className="space-y-2 max-lg:mb-6 lg:basis-full">
          <p className="font-medium">Chapters</p>
          <ol className="space-y-1">
            {chapters.map((c, i) => (
              <li key={i}>
                <button
                  type="button"
                  aria-current={i === at ? "true" : undefined}
                  onClick={() => {
                    goTo(c.start)
                    play()
                  }}
                  className={cn(
                    "flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left",
                    i === at ? "bg-primary font-semibold text-white" : "hover:bg-primary/10",
                  )}
                >
                  <span className="min-w-0 wrap-anywhere">{c.title}</span>
                  <span className="shrink-0 tabular-nums">{formatLoomTime(c.start)}</span>
                </button>
              </li>
            ))}
          </ol>
          <p className="text-muted-foreground">{formatLoomTime(seconds)} in all.</p>
        </nav>
      </div>

      <div className="max-w-3xl text-base leading-relaxed wrap-anywhere">
        {chapters.map((c, i) => (
          <section
            key={i}
            className={cn("border-l-4 py-4 pl-4", i === at ? "border-primary bg-primary/5" : "border-transparent")}
          >
            <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-lg font-semibold text-primary">
              {c.title}
              {i === at && (
                <span className="rounded-full bg-primary px-3 py-0.5 text-xs font-semibold text-white">Now</span>
              )}
            </h3>
            {/* The first thing said is the title, which is just above. */}
            {c.lines.slice(1).map((l, n) =>
              l.heading ? (
                <h4 key={n} className="mt-4 font-medium text-primary">
                  {l.text.replace(/\.$/, "")}
                </h4>
              ) : (
                <div key={n} className="mt-3 space-y-1">
                  <p>{l.text}</p>
                  <SourceLinks sources={l.sources} />
                </div>
              ),
            )}
          </section>
        ))}
      </div>
    </>
  )
}
