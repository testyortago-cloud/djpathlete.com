// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { CourseAudio } from "@/components/admin/study/CourseAudio"
import type { AudioBody } from "@/lib/study/audio-view"

const said = (text: string, heading = false) => ({
  text,
  heading,
  sources: heading ? [] : [{ label: "a.pdf, page 4", href: "/files/f1?page=4", pictureUrl: null }],
})
const audio: AudioBody = {
  url: "/audio?made=1",
  seconds: 100,
  reportChanged: false,
  chapters: [
    {
      title: "Neck",
      start: 0,
      lines: [said("Neck.", true), said("Hold it."), said("Rules of thumb.", true), said("Stop.")],
    },
    { title: "Hip", start: 30, lines: [said("Hip.", true), said("Bend it.")] },
    { title: "Knee", start: 65.4, lines: [said("Knee.", true), said("Load it.")] },
  ],
}

// jsdom plays nothing: the player's own state is set by hand.
let ready = 4
let paused = false
const play = vi.fn(async () => {})
const load = vi.fn()
const el = () => document.querySelector("audio")!
const chapters = () => within(screen.getByRole("navigation", { name: "Chapters" })).getAllByRole("button")
const current = () => chapters().find((b) => b.getAttribute("aria-current") === "true")?.textContent
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const playTo = (seconds: number) => {
  el().currentTime = seconds
  fireEvent.timeUpdate(el())
}

beforeEach(() => {
  vi.clearAllMocks()
  ready = 4
  paused = false
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play)
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(load)
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockImplementation(() => ready)
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(() => paused)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, "mediaSession")
})
const show = () => render(<CourseAudio courseTitle="Shoulder rehab" audio={audio} />)

describe("CourseAudio", () => {
  it("has the browser's own player, the chapters with their times, the words with sources, and a download", () => {
    show()
    expect(el().getAttribute("src")).toBe("/audio?made=1")
    expect(el().controls).toBe(true)
    expect(chapters().map((b) => b.textContent)).toEqual(["Neck0:00", "Hip0:30", "Knee1:05"])
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Neck", "Rules of thumb", "Hip", "Knee"])
    expect(screen.getAllByRole("link", { name: "a.pdf, page 4" })).toHaveLength(4)
    const download = screen.getByRole("link", { name: "Download" })
    expect(download.getAttribute("href")).toBe("/audio?made=1&download=1")
    expect(current()).toBeUndefined()
  })

  it("every button is at least 44 px high", () => {
    show()
    for (const b of [...screen.getAllByRole("button"), screen.getByRole("link", { name: "Download" })]) {
      expect(b.className).toMatch(/\b(min-)?h-11\b/)
    }
  })

  // Something stays in view only as far as the box it is in goes. A box with the chapters ends before the words do.
  it("on a phone the player, Back and Forward stay in view, also beside the words", () => {
    show()
    const stays = el().closest(".sticky")!
    // What the keyboard goes to stops below them, and only while this tab is the open one.
    expect(document.body.querySelector("style")!.textContent).toMatch(
      /:not\(\[hidden\]\) audio\) \{ scroll-padding-top: 12rem/,
    )
    expect(stays).not.toBeNull()
    for (const name of ["Back 15 s", "Forward 15 s"]) {
      expect(stays.contains(screen.getByRole("button", { name }))).toBe(true)
    }
    expect(stays.contains(chapters()[0])).toBe(false)
    let box = stays.parentElement!
    while (box.classList.contains("contents")) box = box.parentElement!
    expect(box.contains(screen.getByRole("heading", { name: "Knee" }))).toBe(true)
  })

  it("marks the chapter being spoken, in the list and in the words", () => {
    show()
    playTo(29.9)
    expect(current()).toBe("Hip0:30") // a hair early, where a jump to it lands
    playTo(29)
    expect(current()).toBe("Neck0:00")
    playTo(99)
    expect(current()).toBe("Knee1:05")
    expect(screen.getByText("Now").parentElement!.textContent).toBe("KneeNow")
  })

  it("a press on a chapter goes there and plays", () => {
    show()
    fireEvent.click(chapters()[1])
    expect(el().currentTime).toBe(30)
    expect(play).toHaveBeenCalledTimes(1)
    expect(current()).toBe("Hip0:30")
  })

  it("before anything is loaded, goes there as soon as it can", () => {
    ready = 0
    show()
    fireEvent.click(chapters()[2])
    press("Back 15 s")
    expect(el().currentTime).toBe(0)
    expect(current()).toBe("Hip0:30")
    fireEvent.loadedMetadata(el())
    expect(el().currentTime).toBeCloseTo(50.4, 5)
  })

  it("15 seconds back and forward, never before the start or after the end", () => {
    show()
    playTo(20)
    press("Back 15 s")
    expect(el().currentTime).toBe(5)
    press("Back 15 s")
    expect(el().currentTime).toBe(0)
    playTo(90)
    press("Forward 15 s")
    expect(el().currentTime).toBe(100)
  })

  it("changes the speed, and keeps it when the sound is loaded again", () => {
    show()
    press("1.5×")
    expect(el().playbackRate).toBe(1.5)
    expect(screen.getByRole("button", { name: "1.5×" }).getAttribute("aria-pressed")).toBe("true")
    expect(screen.getByRole("button", { name: "1×" }).getAttribute("aria-pressed")).toBe("false")
    el().playbackRate = 1
    fireEvent.loadedMetadata(el())
    expect(el().playbackRate).toBe(1.5)
  })

  it("an address that ran out is asked for again, from the same second; a second failure says so", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")))
    show()
    playTo(42)
    fireEvent.error(el())
    expect(load).toHaveBeenCalledTimes(1)
    expect(play).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("alert")).toBeNull()
    el().currentTime = 0
    fireEvent.timeUpdate(el())
    expect(current()).toBe("Hip0:30")
    fireEvent.loadedMetadata(el())
    expect(el().currentTime).toBe(42)

    fireEvent.error(el())
    expect(load).toHaveBeenCalledTimes(1)
    expect((await screen.findByRole("alert")).textContent).toContain("could not be loaded")
    fireEvent.playing(el())
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("says to refresh the page when the audio was made again", async () => {
    const fetched = vi.fn().mockResolvedValue({ status: 409 })
    vi.stubGlobal("fetch", fetched)
    show()
    playTo(42)
    fireEvent.error(el())
    fireEvent.error(el())
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This audio was made again. Refresh the page to hear the new one.",
    )
    // Not through the service worker, and without following the address to the file.
    expect(fetched).toHaveBeenCalledWith("/audio?made=1", { method: "HEAD", redirect: "manual" })
  })

  it.each([
    [409, "This audio was made again. Refresh the page to hear the new one."],
    [0, undefined], // the address leads on to the file
  ])("Download on a page whose audio answers %i says: %s", async (status, said) => {
    const fetched = vi.fn().mockResolvedValue({ status })
    vi.stubGlobal("fetch", fetched)
    show()
    const link = screen.getByRole("link", { name: "Download" })
    link.addEventListener("click", (e) => e.preventDefault()) // jsdom cannot follow it
    await act(async () => void fireEvent.click(link))
    expect(fetched).toHaveBeenCalledWith("/audio?made=1", { method: "HEAD", redirect: "manual" })
    expect(screen.queryByRole("alert")?.textContent).toBe(said)
  })

  it("tells the lock screen the chapter, when the browser can", () => {
    const session: { metadata: unknown } = { metadata: null }
    Object.defineProperty(navigator, "mediaSession", { value: session, configurable: true })
    vi.stubGlobal(
      "MediaMetadata",
      class {
        constructor(readonly init: object) {}
      },
    )
    show()
    expect(session.metadata).toBeNull()
    playTo(31)
    expect(session.metadata).toEqual({ init: { title: "Hip", artist: "Shoulder rehab" } })
  })
})
