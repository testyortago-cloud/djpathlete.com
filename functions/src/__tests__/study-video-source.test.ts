import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest"
import { execFileSync } from "node:child_process"
import { createReadStream, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import ffmpegPath from "ffmpeg-static"
import sharp from "sharp"
import { extractAudio, extractFrames, parseProbe, probeVideo, withLocalUrl } from "../study/video-source.js"

describe("parseProbe", () => {
  it("reads the length and whether there is sound", () => {
    const out = [
      "Input #0, mov,mp4, from 'x':",
      "  Duration: 04:01:00.04, start: 0.000000, bitrate: 1 kb/s",
      "  Stream #0:0[0x1](und): Video: h264",
      "  Stream #0:1[0x2](eng): Audio: aac",
    ].join("\n")
    expect(parseProbe(out)).toEqual({ seconds: 14460.04, hasAudio: true })
    expect(parseProbe(out.replace(/04:01:00.04/, "N/A").replace("Audio: aac", "Data: none"))).toEqual({
      seconds: null,
      hasAudio: false,
    })
    expect(parseProbe("x: Invalid data found when processing input")).toBeNull()
  })
})

// The real ffmpeg on small made clips: no speech, no AI call.
describe("ffmpeg, for real", () => {
  let dir: string
  let server: Server
  let base: string
  /** Answers one request itself (true), or lets the file be sent whole. Set per test. */
  let trouble: ((req: IncomingMessage, res: ServerResponse, from: number, size: number) => boolean) | null = null
  afterEach(() => void (trouble = null))
  const make = (name: string, args: string[]) =>
    execFileSync(ffmpegPath as unknown as string, ["-v", "error", "-y", ...args, join(dir, name)])
  const out = (name: string) => {
    const d = join(dir, name)
    mkdirSync(d)
    return d
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "study-video-test-"))
    make("short.mp4", ["-f", "lavfi", "-i", "color=red:s=320x180:r=10:d=3"])
    // Red for 20 s, then blue to 40 s, a key frame every second, with a quiet sound track.
    make("long.mp4", [
      ...["-f", "lavfi", "-i", "color=red:s=320x180:r=5:d=20", "-f", "lavfi", "-i", "color=blue:s=320x180:r=5:d=20"],
      ...["-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono:d=40"],
      ...["-filter_complex", "[0][1]concat=n=2[v]", "-map", "[v]", "-map", "2:a", "-g", "5", "-shortest"],
    ])
    // A stand-in for Storage that answers byte ranges, so ffmpeg reads through withLocalUrl as it will deployed.
    server = createServer((req, res) => {
      const path = join(dir, basename(req.url!))
      const size = statSync(path).size
      const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0)
      if (trouble?.(req, res, from, size)) return
      res.writeHead(206, {
        "content-length": size - from,
        "content-range": `bytes ${from}-${size - 1}/${size}`,
        "accept-ranges": "bytes",
      })
      createReadStream(path, { start: from }).pipe(res)
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }, 30_000)
  afterAll(() => {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it("a 3-second silent clip gives one picture, 640 px wide", async () => {
    const pictures = await withLocalUrl(`${base}/short.mp4`, (url) => extractFrames(url, out("short")))
    expect(pictures).toHaveLength(1)
    expect(await sharp(pictures[0]).metadata()).toMatchObject({ format: "webp", width: 640, height: 360 })
  })

  it("picture n is what was on screen at n × 15 s, never later", async () => {
    const pictures = await withLocalUrl(`${base}/long.mp4`, (url) => extractFrames(url, out("long")))
    const seen = await Promise.all(
      pictures.slice(0, 3).map(async (p) => {
        const { channels } = await sharp(p).stats()
        return channels[0].mean > channels[2].mean ? "red" : "blue"
      }),
    )
    expect(seen).toEqual(["red", "red", "blue"]) // 0 s, 15 s, 30 s; the change is at 20 s
    expect(pictures).toHaveLength(3)
  })

  it("sound of exactly 20 minutes is two pieces, with no sliver after them", async () => {
    make("exact.m4a", ["-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono:d=1200", "-c:a", "aac", "-b:a", "16k"])
    const audio = await withLocalUrl(`${base}/exact.m4a`, (url) => extractAudio(url, out("exact")))
    expect(audio.pieces.map((p) => basename(p))).toEqual(["000.mp3", "001.mp3"])
  }, 30_000)

  it("reads the length and the sound of a clip", async () => {
    await withLocalUrl(`${base}/long.mp4`, async (url) => {
      const probe = await probeVideo(url)
      expect(probe.hasAudio).toBe(true)
      expect(probe.seconds).toBeCloseTo(40, 0)
      const audio = await extractAudio(url, out("audio"))
      expect(audio.pieces.map((p) => basename(p))).toEqual(["000.mp3"])
      expect(audio.seconds).toBeCloseTo(40, 0)
    })
    await withLocalUrl(`${base}/short.mp4`, async (url) => {
      expect(await probeVideo(url)).toMatchObject({ hasAudio: false })
    })
  })

  describe("when Storage stops answering partway", () => {
    /** A long enough clip that ffmpeg is still reading when it breaks; a key frame every 5 s. */
    beforeAll(() => {
      make("talk.mp4", [
        ...["-f", "lavfi", "-i", "testsrc2=s=160x90:r=2:d=1500", "-f", "lavfi", "-i", "sine=440:r=16000:d=1500"],
        ...["-c:v", "libx264", "-preset", "ultrafast", "-g", "10", "-c:a", "aac", "-movflags", "+faststart"],
      ])
    }, 60_000)

    const sendUpTo = (res: ServerResponse, from: number, end: number, size: number) => {
      res.writeHead(206, {
        "content-length": size - from,
        "content-range": `bytes ${from}-${size - 1}/${size}`,
        "accept-ranges": "bytes",
      })
      createReadStream(join(dir, "talk.mp4"), { start: from, end: end - 1 })
        .on("end", () => setTimeout(() => res.destroy(), 50))
        .pipe(res, { end: false })
    }
    /** Everything up to 40% arrives; after that, `after` answers, for as many requests as `times`. */
    const breakAt40 = (after: "503" | "dropped", times = Infinity) => {
      let broke = 0
      trouble = (_req, res, from, size) => {
        const cut = Math.floor(size * 0.4)
        if (from < cut && broke === 0) {
          broke++
          sendUpTo(res, from, cut, size)
          return true
        }
        if (broke > times) return false
        broke++
        if (after === "503") res.writeHead(503).end()
        else res.destroy()
        return true
      }
    }
    const jobs = {
      sound: (url: string, name: string) => extractAudio(url, out(name), { reconnectSeconds: 1 }).then((a) => a.pieces),
      pictures: (url: string, name: string) => extractFrames(url, out(name), { reconnectSeconds: 1 }),
    }

    it.each([
      ["sound", "503"],
      ["sound", "dropped"],
      ["pictures", "503"],
      ["pictures", "dropped"],
    ] as const)(
      "%s cut short for good (%s) is an error, never a shorter result",
      async (job, after) => {
        vi.spyOn(console, "warn").mockImplementation(() => {})
        breakAt40(after)
        let ffmpegAnswered: number | null = null
        const run = withLocalUrl(`${base}/talk.mp4`, async (url) => {
          const files = await jobs[job](url, `${job}-${after}`)
          ffmpegAnswered = files.length
        })
        await expect(run).rejects.toThrow("could not be read to its end")
        // ffmpeg itself called it a success, with part of the video: that is what must not get through.
        expect(ffmpegAnswered).toBeGreaterThan(0)
      },
      30_000,
    )

    it.each([
      ["sound", 3],
      ["pictures", 100],
    ] as const)(
      "%s that broke once and carried on is whole",
      async (job, files) => {
        vi.spyOn(console, "warn").mockImplementation(() => {})
        breakAt40("dropped", 0)
        const got = await withLocalUrl(`${base}/talk.mp4`, (url) => jobs[job](url, `${job}-once`))
        expect(got).toHaveLength(files)
      },
      30_000,
    )

    it("a 503 in the middle that goes away is recovered from too", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {})
      breakAt40("503", 1)
      const got = await withLocalUrl(`${base}/talk.mp4`, (url) =>
        extractAudio(url, out("sound-503-once"), { reconnectSeconds: 7 }),
      )
      expect(got.pieces).toHaveLength(3)
      expect(got.seconds).toBeCloseTo(1500, 0)
    }, 30_000)

    it("a reader that closes its own connection partway is not a break", async () => {
      const ok = await withLocalUrl(`${base}/talk.mp4`, async (url) => {
        const stop = new AbortController()
        const res = await fetch(url, { signal: stop.signal })
        await res.body!.getReader().read()
        stop.abort()
        await new Promise((r) => setTimeout(r, 100))
        return "ok"
      })
      expect(ok).toBe("ok")
    })

    it("stops ffmpeg when its time is up, with the time limit as the reason", async () => {
      trouble = (_req, res, from, size) => {
        res.writeHead(206, { "content-length": size - from }) // and then nothing
        res.flushHeaders()
        return true
      }
      const run = withLocalUrl(`${base}/talk.mp4`, (url) =>
        extractAudio(url, out("late"), { signal: AbortSignal.timeout(300) }),
      )
      await expect(run).rejects.toMatchObject({ name: "TimeoutError" })
    })
  })
})
