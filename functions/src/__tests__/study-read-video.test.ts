import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { fakeBucket, fakeDb } from "./study-fakes.js"

let bucket: ReturnType<typeof fakeBucket>
const indexMock = vi.fn(async () => ({ passages: 1, costUsd: 0 }))
vi.mock("../study/index-file.js", () => ({
  indexStudyFile: (...args: unknown[]) => indexMock(...(args as [])),
  clearStudyChunks: async () => {},
}))
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: () => bucket.bucket }) }))

// ffmpeg is faked here; the real one has its own short test in study-video-source.test.ts.
const probeMock = vi.fn()
const audioMock = vi.fn()
vi.mock("../study/video-source.js", async (original) => ({
  ...(await original<typeof import("../study/video-source.js")>()),
  withStudyVideo: async (_path: string, use: (url: string) => unknown) => use("http://local/video"),
  probeVideo: (...a: unknown[]) => probeMock(...a),
  extractAudio: (...a: unknown[]) => audioMock(...a),
}))

import { processStudyFile } from "../study/process-file.js"
import { parseSpeech, readVideo, speechCost, SPEECH } from "../study/read-video.js"
import { isTooLong } from "../study/video-source.js"

const BIZ = "22222222-2222-2222-2222-222222222222"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const FILE = "00000000-0000-0000-0000-0000000000f1"
const DIR = `study/${BIZ}/${COURSE}/${FILE}`
const TOO_LONG = "This video is over 4 hours. Cut it into parts, then add them."

const row = () => ({
  id: FILE,
  business_id: BIZ,
  course_id: COURSE,
  kind: "video",
  status: "processing",
  processing_started_at: null,
  storage_path: `${DIR}-talk.mp4`,
  source_url: null,
  original_name: "talk.mp4",
  mime: "video/mp4",
})

const said = (word: string, n = 40) => Array.from({ length: n }, (_, i) => `${word}${i}`).join(" ")
const answer = (segments: unknown[]) => new Response(JSON.stringify({ text: "…", segments }), { status: 200 })

const fetchMock = vi.fn()
let written: string[]
/** Pretends ffmpeg wrote `n` pieces. */
const pieces = (n: number, seconds: number | null) =>
  audioMock.mockImplementation(async (_url: string, dir: string) => {
    written = Array.from({ length: n }, (_, i) => join(dir, `00${i}.mp3`))
    await Promise.all(written.map((p, i) => writeFile(p, `piece ${i}`)))
    return { pieces: written, seconds }
  })

const run = async () => {
  bucket = fakeBucket()
  const db = fakeDb(row())
  const outcome = await processStudyFile(db.client, { businessId: BIZ, fileId: FILE })
  return { outcome, final: db.final().payload as Record<string, unknown> }
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  vi.stubEnv("OPENROUTER_API_KEY", "test-key")
  probeMock.mockResolvedValue({ seconds: 900, hasAudio: true })
  pieces(2, 900)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("speech-to-text answers", () => {
  it("moves a later piece's times on by 10 minutes each, start and end", () => {
    const heard = { segments: [{ start: 12.5, end: 20.25, text: " A made-up line. " }] }
    expect(parseSpeech(heard, 0)).toEqual([{ start: 12.5, end: 20.25, text: "A made-up line." }])
    expect(parseSpeech(heard, 1)).toEqual([{ start: 612.5, end: 620.25, text: "A made-up line." }])
    expect(parseSpeech(heard, 23)[0].start).toBe(23 * 600 + 12.5)
  })

  it("drops empty lines and lines with no usable time", () => {
    const segments = [
      { start: 0, end: 1, text: "  " },
      { start: 1, end: 2 },
      { end: 3, text: "No start" },
      { start: 3, end: 4, text: "Kept" },
    ]
    expect(parseSpeech({ segments }, 0)).toEqual([{ start: 3, end: 4, text: "Kept" }])
    expect(parseSpeech({ text: "" }, 0)).toEqual([])
  })

  it("words that come back without times are an error, not silence", () => {
    expect(() => parseSpeech({ text: "Something was said" }, 0)).toThrow(/without times/)
  })

  it("an hour costs $0.027", () => {
    expect(speechCost(3600)).toBeCloseTo(0.027, 10)
  })
})

describe("the 4-hour limit", () => {
  it("4:00:00 passes, 4:01:00 does not", () => {
    expect(isTooLong(4 * 3600)).toBe(false)
    expect(isTooLong(4 * 3600 + 0.04)).toBe(false)
    expect(isTooLong(4 * 3600 + 60)).toBe(true)
  })
})

describe("reading a video", () => {
  it("sends each piece, writes timed lines over the whole video with the cost, and stores the length", async () => {
    // Answered by piece, not by call: the pieces go out together, in no fixed order.
    const second = Buffer.from("piece 1").toString("base64")
    fetchMock.mockImplementation(async (_url: string, init: { body: string }) =>
      init.body.includes(second)
        ? answer([{ start: 12.5, end: 40, text: said("beta") }])
        : answer([{ start: 0, end: 30, text: said("alpha") }]),
    )
    const { outcome, final } = await run()
    expect(outcome).toBe("ready")
    expect(final).toMatchObject({ status: "ready", status_reason: null, duration_seconds: 900, page_count: null })

    const doc = bucket.json(`${DIR}/pages.json`)
    expect(doc).toMatchObject({ version: 1, fileId: FILE, kind: "video", pages: [], model: SPEECH.model })
    expect(doc.costUsd).toBeCloseTo(900 * 0.0000075, 10)
    expect(doc.segments.map((s: { start: number; end: number }) => [s.start, s.end])).toEqual([
      [0, 30],
      [612.5, 640],
    ])

    const [url, init] = fetchMock.mock.calls.find(([, i]) => i.body.includes(second))!
    expect(url).toBe("https://openrouter.ai/api/v1/audio/transcriptions")
    expect(JSON.parse(init.body)).toEqual({
      model: "openai/whisper-large-v3",
      input_audio: { data: second, format: "mp3" },
      response_format: "verbose_json",
      timestamp_granularities: ["segment"],
    })
  })

  it("deletes each piece once it is answered", async () => {
    pieces(4, 2400)
    let gone: boolean[] = []
    fetchMock.mockImplementation(async () => {
      gone = written.map((p) => !existsSync(p)) // ends as the fourth request, sent when one of the first three is done
      return answer([{ start: 0, end: 30, text: said("alpha") }])
    })
    await run()
    expect(gone.filter(Boolean).length).toBeGreaterThan(0)
    expect(gone[3]).toBe(false)
  })

  it("over 4 hours: unreadable with the reason, before any sound is taken or sent", async () => {
    probeMock.mockResolvedValue({ seconds: 4 * 3600 + 60, hasAudio: true })
    const { outcome, final } = await run()
    expect(outcome).toBe("unreadable")
    expect(final).toMatchObject({ status_reason: TOO_LONG })
    expect(audioMock).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("a video that does not say its length is measured from its sound, and refused over 4 hours", async () => {
    probeMock.mockResolvedValue({ seconds: null, hasAudio: true })
    pieces(2, 4 * 3600 + 5)
    const { outcome, final } = await run()
    expect(outcome).toBe("unreadable")
    expect(final).toMatchObject({ status_reason: TOO_LONG })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("under 50 words in the whole video: unreadable, no speech heard, not indexed", async () => {
    fetchMock.mockImplementation(async () => answer([{ start: 0, end: 5, text: "Thank you." }]))
    const { outcome, final } = await run()
    expect(outcome).toBe("unreadable")
    expect(final).toMatchObject({
      status_reason: "We couldn't hear any speech in this video. Check that it has sound, then add it again.",
    })
    expect(indexMock).not.toHaveBeenCalled()
  })

  it("no sound track at all: the same reason, and nothing is sent", async () => {
    probeMock.mockResolvedValue({ seconds: 60, hasAudio: false })
    const { outcome, final } = await run()
    expect(outcome).toBe("unreadable")
    expect(final).toMatchObject({
      status_reason: "We couldn't hear any speech in this video. Check that it has sound, then add it again.",
    })
    expect(bucket.json(`${DIR}/pages.json`)).toMatchObject({ costUsd: 0, model: null })
    expect(audioMock).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("a 402 fails with the balance reason and is not asked again", async () => {
    fetchMock.mockImplementation(async () => new Response("Insufficient credits", { status: 402 }))
    const { outcome, final } = await run()
    expect(outcome).toBe("failed")
    expect(final).toMatchObject({ status_reason: "The AI balance is empty. Top it up, then press Try again." })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("a server error on one piece is tried once more", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("busy", { status: 502 }))
      .mockImplementation(async () => answer([{ start: 0, end: 30, text: said("alpha") }]))
    expect((await run()).outcome).toBe("ready")
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it("a piece that keeps failing fails the file, with the plain reason", async () => {
    fetchMock.mockImplementation(async () => new Response("busy", { status: 502 }))
    const { outcome, final } = await run()
    expect(outcome).toBe("failed")
    expect(final).toMatchObject({ status_reason: "Something went wrong reading this file. Press Try again." })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  describe("several pieces at once, inside the time limit", () => {
    const pieceOf = (init: { body: string }) =>
      Number(Buffer.from(JSON.parse(init.body).input_audio.data, "base64").toString().split(" ")[1])
    const sentPieces = () => fetchMock.mock.calls.map(([, init]) => pieceOf(init))
    /** Never answers; rejects when it is dropped, as the real fetch does. */
    const hang = (init: { signal: AbortSignal }) =>
      new Promise<Response>((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)))

    it("sends 3 at a time and keeps the lines in the order of the video", async () => {
      probeMock.mockResolvedValue({ seconds: 4200, hasAudio: true })
      pieces(7, 4200)
      let open = 0
      let most = 0
      fetchMock.mockImplementation(async (_url: string, init: { body: string }) => {
        most = Math.max(most, ++open)
        const i = pieceOf(init)
        await new Promise((r) => setTimeout(r, i % 3 === 0 ? 30 : 5)) // later pieces answer first
        open--
        return answer([{ start: 1, end: 5, text: said(`p${i}w`, 10) }])
      })
      expect((await run()).outcome).toBe("ready")
      expect(most).toBe(3)
      const starts = bucket.json(`${DIR}/pages.json`).segments.map((s: { start: number }) => s.start)
      expect(starts).toEqual([1, 601, 1201, 1801, 2401, 3001, 3601])
    })

    it("after one piece fails, starts no more, drops the others, and logs what was paid", async () => {
      probeMock.mockResolvedValue({ seconds: 6000, hasAudio: true })
      pieces(10, 6000)
      fetchMock.mockImplementation(async (_url: string, init: { body: string; signal: AbortSignal }) => {
        const i = pieceOf(init)
        if (i === 0) return answer([{ start: 0, end: 5, text: "Made up." }])
        if (i === 1) {
          await new Promise((r) => setTimeout(r, 20))
          return new Response("Insufficient credits", { status: 402 })
        }
        return hang(init)
      })
      const { outcome, final } = await run()
      expect(outcome).toBe("failed")
      expect(final).toMatchObject({ status_reason: "The AI balance is empty. Top it up, then press Try again." })
      expect(sentPieces().sort()).toEqual([0, 1, 2, 3])
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("1 of 10 piece(s) paid for, $0.00450; 3 more"))
    })

    const MINUTES_25 = 25 * 60_000
    const late = (left: number) =>
      readVideo({ supabase: {} as never, file: row() as never, startedAt: Date.now() - MINUTES_25 + left })
    const REASON = "This video took too long to read. Cut it into shorter parts, then add them."

    it("at the time limit, counted from the task's start, drops what is in flight and says why", async () => {
      bucket = fakeBucket()
      pieces(2, 900)
      fetchMock.mockImplementation((_url: string, init: { signal: AbortSignal }) => hang(init))
      await expect(late(150)).rejects.toThrow(REASON)
      expect(fetchMock).toHaveBeenCalledTimes(2) // not tried again
      expect(bucket.log).toEqual([])
    })

    it("time spent on the sound counts: none is left, so no speech is paid for", async () => {
      bucket = fakeBucket()
      audioMock.mockImplementation(async (_url: string, _dir: string, { signal }: { signal: AbortSignal }) => {
        await new Promise((r) => signal.addEventListener("abort", r))
        throw signal.reason
      })
      await expect(late(50)).rejects.toThrow(REASON)
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })
})
