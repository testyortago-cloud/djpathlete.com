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
import { parseSpeech, speechCost, SPEECH } from "../study/read-video.js"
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
    fetchMock
      .mockResolvedValueOnce(answer([{ start: 0, end: 30, text: said("alpha") }]))
      .mockResolvedValueOnce(answer([{ start: 12.5, end: 40, text: said("beta") }]))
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

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe("https://openrouter.ai/api/v1/audio/transcriptions")
    expect(JSON.parse(init.body)).toEqual({
      model: "openai/whisper-large-v3",
      input_audio: { data: Buffer.from("piece 1").toString("base64"), format: "mp3" },
      response_format: "verbose_json",
      timestamp_granularities: ["segment"],
    })
  })

  it("deletes each piece once it is sent", async () => {
    const there: boolean[][] = []
    fetchMock.mockImplementation(async () => {
      there.push(written.map((p) => existsSync(p)))
      return answer([{ start: 0, end: 30, text: said("alpha") }])
    })
    await run()
    expect(there).toEqual([
      [true, true],
      [false, true],
    ])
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
    expect(final).toMatchObject({ status_reason: "We couldn't hear any speech in this video." })
    expect(indexMock).not.toHaveBeenCalled()
  })

  it("no sound track at all: the same reason, and nothing is sent", async () => {
    probeMock.mockResolvedValue({ seconds: 60, hasAudio: false })
    const { outcome, final } = await run()
    expect(outcome).toBe("unreadable")
    expect(final).toMatchObject({ status_reason: "We couldn't hear any speech in this video." })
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
})
