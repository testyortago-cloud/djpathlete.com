import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest"
import { execFileSync, spawnSync } from "node:child_process"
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

  it("cuts only between lines, at most 1,000 words each, and loses nothing", () => {
    const lines = [line(700), line(300), line(1), line(999), line(2)]
    const pieces = cutPieces(lines)
    expect(pieces.map((p) => p.words)).toEqual([1000, 1000, 2])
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
    ["as long as the voice can go, so cut off", () => tone(655), 1000],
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

  describe("a request that was paid for but never arrived", () => {
    /** Speech's headers arrive, then the body breaks off. */
    const broken = (id: string) =>
      new Response(new ReadableStream({ pull: (c) => c.error(new Error("broke off")) }), {
        headers: { "x-generation-id": id },
      })
    const bills: Record<string, number> = { lost: 0.03, lost2: 0.02, good: 0.01 }
    function answers(...speech: (() => Response)[]) {
      fetchMock.mockImplementation(async (url: string) => {
        const id = /generation\?id=(.*)/.exec(url)?.[1]
        return id ? new Response(JSON.stringify({ data: { total_cost: bills[id] } })) : speech.shift()!()
      })
    }
    const good = () => new Response(new Uint8Array(tone(3)), { headers: { "x-generation-id": "good" } })

    it("is counted when the next try is good", async () => {
      answers(() => broken("lost"), good)
      expect((await speak(5)).costUsd).toBeCloseTo(0.04, 10)
    })

    it("is counted for every try when none is good", async () => {
      answers(
        () => broken("lost"),
        () => broken("lost2"),
      )
      expect(costOfError(await speak(5).catch((e) => e))).toBeCloseTo(0.05, 10)
    })

    it("is logged, with a guess and how many, when not even its headers came", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {})
      answers(() => {
        throw new Error("no connection")
      }, good)
      expect((await speak(27)).costUsd).toBe(0.01)
      expect(error.mock.calls).toEqual([
        ["[study] 1 speech request(s) of 27 words got no answer and may be charged, about $0.00306"],
      ])
    })

    it("a refusal is not counted as one", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {})
      answers(() => new Response("busy", { status: 503 }), good)
      expect((await speak(5)).costUsd).toBe(0.01)
      expect(error).not.toHaveBeenCalled()
    })
  })

  it("a 402 throws at once, with its status", async () => {
    fetchMock.mockImplementation(async () => new Response("no credit", { status: 402 }))
    expect((await speak(5).catch((e) => e)).status).toBe(402)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

it("joined pieces are as long as their lengths and pauses added up, in mono mp3", async () => {
  const lengths = [2.37, 5.91, 1.04, 3.333]
  const pieces: { path: string; pause: number }[] = []
  let total = 0
  for (const [i, s] of lengths.entries()) {
    openRouter(tone(s))
    const path = join(dir, `p${i}.flac`)
    total += (await speakPiece({ text: "x", words: 1 }, path, signal)).seconds
    const pause = i === 1 ? 1 : 0
    total += pause
    pieces.push({ path, pause })
  }
  const mp3 = join(dir, "all.mp3")
  await joinSpeech(pieces, mp3)
  const silences = ["-i", mp3, "-af", "silencedetect=n=-50dB:d=0.5", "-f", "null", "-"]
  const { stderr } = spawnSync(ffmpegPath as unknown as string, silences, { encoding: "utf8" })
  expect([...stderr.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Math.round(Number(m[1]) * 10) / 10)).toEqual([8.3])
  expect((await probeVideo(mp3)).seconds).toBeCloseTo(total, 0)
  expect(Math.abs((await probeVideo(mp3)).seconds! - total)).toBeLessThan(0.1)
  expect(readFileSync(mp3).length / total).toBeGreaterThan(7_500) // 64 kbps is 8,000 bytes a second
  expect(readFileSync(mp3).length / total).toBeLessThan(8_800)
  expect(VOICE.usdPerSecond * 60).toBeCloseTo(0.0136, 10)
})
