import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import ffmpegPath from "ffmpeg-static"
import { costOfError } from "../study/ask-model.js"
import { COST_WAITS_MS, cutPieces, pieceHash, speakPiece, speechCost, VOICE } from "../study/speak.js"
import { joinSpeech, probeVideo } from "../study/video-source.js"

// The real ffmpeg, on tones it makes itself. Only OpenRouter is faked.
let dir: string
const tone = (seconds: number) => {
  const path = join(dir, `tone-${seconds}.wav`)
  const make = ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=300:r=24000:d=${seconds}`, path]
  execFileSync(ffmpegPath as unknown as string, make)
  return readFileSync(path)
}
const fetchMock = vi.fn()
/** Speech answers `wav`; the cost is found at the `foundAt`th ask (never, when 0). */
function openRouter(wav: Buffer, foundAt = 1) {
  let asked = 0
  fetchMock.mockImplementation(async (url: string) => {
    if (!url.includes("/generation?id=gen-1")) {
      return new Response(new Uint8Array(wav), { headers: { "x-generation-id": "gen-1" } })
    }
    if (++asked !== foundAt) return new Response("{}", { status: 404 })
    return new Response(JSON.stringify({ data: { total_cost: 0.0042 } }))
  })
}
const signal = new AbortController().signal
const speak = (words: number) => speakPiece({ text: "Hold it.", words }, join(dir, "out.flac"), signal)

beforeAll(() => void (dir = mkdtempSync(join(tmpdir(), "study-speak-test-"))))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.stubGlobal("fetch", fetchMock)
  vi.stubEnv("OPENROUTER_API_KEY", "test-key")
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("cutPieces", () => {
  const line = (n: number, w = "word") => Array(n).fill(w).join(" ")

  it("cuts only between lines, at most 1,200 words each, and loses nothing", () => {
    const lines = [line(700), line(500), line(1), line(1199), line(2)]
    const pieces = cutPieces(lines)
    expect(pieces.map((p) => p.words)).toEqual([1200, 1200, 2])
    expect(pieces.map((p) => p.text).join("\n\n")).toBe(lines.join("\n\n"))
  })

  it("the hash is of the exact text", () => {
    expect(pieceHash("Hold it.")).toBe(pieceHash("Hold it."))
    expect(pieceHash("Hold it.")).not.toBe(pieceHash("Hold it"))
  })
})

describe("speakPiece", () => {
  it("asks for the voice as wav, and answers the measured length and the real cost", async () => {
    openRouter(tone(3))
    const out = await speak(5)
    expect(out.seconds).toBeCloseTo(3, 1)
    expect(out.costUsd).toBe(0.0042)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      model: "google/gemini-3.8-flash-tts",
      voice: "Sulafat",
      input: "Hold it.",
      response_format: "wav",
    })
  })

  it.each([
    ["far too short", () => tone(3), 28],
    ["empty", () => Buffer.alloc(0), 1],
    ["as long as the voice can go, so cut off", () => tone(655), 1200],
  ])("a piece that is %s throws, with what it cost", async (_name, wav, words) => {
    openRouter(wav())
    const err = await speak(words).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(costOfError(err)).toBe(0.0042)
  })

  it("3 seconds for 27 words is just long enough", async () => {
    openRouter(tone(3))
    expect((await speak(27)).seconds).toBeCloseTo(3, 1)
  })

  describe("the cost", () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout"] }))
    afterEach(() => void vi.useRealTimers())
    const waited = async (p: Promise<{ seconds: number; costUsd: number }>) => {
      let done = false
      void p.finally(() => (done = true))
      while (!done) {
        await vi.advanceTimersByTimeAsync(1000)
        await new Promise((r) => setImmediate(r))
      }
      return p
    }

    it("is asked for again when it is not there yet", async () => {
      openRouter(tone(3), 3)
      expect((await waited(speak(5))).costUsd).toBe(0.0042)
    })

    it("is worked out from the length when it never appears", async () => {
      openRouter(tone(3), 0)
      const out = await waited(speak(5))
      expect(out.costUsd).toBeCloseTo(speechCost(out.seconds), 10)
      expect(out.costUsd).toBeCloseTo((3 * 0.0136) / 60, 5)
      expect(fetchMock).toHaveBeenCalledTimes(1 + COST_WAITS_MS.length)
    })
  })

  it("a 402 throws at once, with its status", async () => {
    fetchMock.mockImplementation(async () => new Response("no credit", { status: 402 }))
    expect((await speak(5).catch((e) => e)).status).toBe(402)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

it("joined pieces are as long as their lengths added up, in mono mp3", async () => {
  const lengths = [2.37, 5.91, 1.04, 3.333]
  const pieces: string[] = []
  let total = 0
  for (const [i, s] of lengths.entries()) {
    openRouter(tone(s))
    const path = join(dir, `p${i}.flac`)
    total += (await speakPiece({ text: "x", words: 1 }, path, signal)).seconds
    pieces.push(path)
  }
  const mp3 = join(dir, "all.mp3")
  await joinSpeech(pieces, mp3)
  expect((await probeVideo(mp3)).seconds).toBeCloseTo(total, 0)
  expect(Math.abs((await probeVideo(mp3)).seconds! - total)).toBeLessThan(0.1)
  expect(readFileSync(mp3).length / total).toBeGreaterThan(7_500) // 64 kbps is 8,000 bytes a second
  expect(readFileSync(mp3).length / total).toBeLessThan(8_800)
  expect(VOICE.usdPerSecond * 60).toBeCloseTo(0.0136, 10)
})
