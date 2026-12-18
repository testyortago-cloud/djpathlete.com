import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fakeBucket } from "./study-fakes.js"

const createMock = vi.fn()
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))
let bucket: ReturnType<typeof fakeBucket>
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: () => bucket.bucket }) }))

import { AI_BALANCE_EMPTY } from "../study/failure-reason.js"
import {
  AUDIO_FAILED,
  generateAudio,
  REPORT_FIRST,
  UPLOAD_WAITS_MS,
  type AudioContent,
  type AudioDraft,
} from "../study/generate-audio.js"
import { generateWriteUp } from "../study/generate-write-up.js"
import { WRITING_TOOK_TOO_LONG } from "../study/run-write-up.js"
import { COST_WAITS_MS } from "../study/speak.js"
import { probeVideo } from "../study/video-source.js"
import { BIZ, course, error402, reply, RUN, type Row } from "./study-write-up-fakes.js"

COST_WAITS_MS.splice(0, COST_WAITS_MS.length, 0)
UPLOAD_WAITS_MS.fill(0)
const FOLDER = `study/${BIZ}/c1/audio/`
const RUN_2 = { ...RUN, runToken: "run-2" }

const line = (text: string, ...cites: string[]) => ({ text, cites })
const chapter = (n: number, extra: Row = {}) => ({
  file_ids: [`f${n}`],
  title: `Part ${n}`,
  source_hash: `h${n}`,
  dropped: 0,
  sections: [
    { key: "teaching", lines: [line(`Fact ${n} is taught.`, `f${n}-0`)] },
    { key: "tests_and_exercises", lines: [line(`Test ${n}, 2×10.`, `f${n}-1`)] },
    { key: "rules_of_thumb", lines: [] as ReturnType<typeof line>[] },
  ],
  ...extra,
})
/** A course whose finished report has the chapters given, and an audio row waiting to be made. */
function audioOf(chapters: ReturnType<typeof chapter>[], output: Row = {}, failOn?: Parameters<typeof course>[2]) {
  const c = course(8, { kind: "audio", ...output }, failOn)
  // The passages say what the chapters' lines say, numbers and all.
  for (const chunk of c.tables.study_chunks) {
    const n = (chunk.file_id as string).slice(1)
    chunk.text = `Fact ${n} is taught. Test ${n}, 2×10.`
  }
  const report: Row = {
    id: "out-r",
    business_id: BIZ,
    course_id: "c1",
    kind: "report",
    status: "ready",
    content: { modules: [{ module_id: "m1", title: "M", source_hash: "h", chapters }], unread_files: 0 },
    generated_at: "2026-12-18T10:00:00+00:00",
  }
  c.tables.study_outputs.push(report)
  return { ...c, report }
}
const contentOf = (row: Row) => row.content as AudioContent
const draftOf = (row: Row) => row.draft as AudioDraft

/** Rewriting says "×" in words for $0.002 a chapter; the check says yes for $0.001. */
function model(rewrite: (n: number, signal?: AbortSignal) => unknown = () => undefined) {
  let calls = 0
  createMock.mockImplementation(async (body, opts?: { signal?: AbortSignal }) => {
    const text: string = body.messages[1].content
    if (body.messages[0].content.includes("You check lines")) {
      const n = (text.match(/<line n=/g) ?? []).length
      return reply({ verdicts: Array.from({ length: n }, (_, i) => ({ line: i + 1, supported: true })) }, 0.001)
    }
    const instead = await rewrite(++calls, opts?.signal)
    if (instead) return instead
    const lines = [...text.matchAll(/<line n="(\d+)">(.*)<\/line>/g)]
    return reply({ lines: lines.map(([, n, t]) => ({ line: Number(n), text: t.replace("×", " times ") })) }, 0.002)
  })
  return () => calls
}

/** A quiet wav of so many seconds, as the voice answers. */
function wav(seconds: number): Buffer {
  const data = Buffer.alloc(Math.round(seconds * 24_000) * 2, 1)
  const head = Buffer.alloc(44)
  head.write("RIFF", 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write("WAVEfmt ", 8)
  head.writeUInt32LE(16, 16)
  for (const [at, v] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    head.writeUInt16LE(v, at)
  head.writeUInt32LE(24_000, 24)
  head.writeUInt32LE(48_000, 28)
  head.write("data", 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

let spoken: string[]
let atOnce: number
/** The voice: the nth piece asked for lasts 2 + n/3 seconds and costs $0.01, unless `instead` answers. */
function voice(instead: (n: number, text: string, signal: AbortSignal) => unknown = () => undefined) {
  spoken = []
  atOnce = 0
  let going = 0
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.includes("/generation?")) return new Response(JSON.stringify({ data: { total_cost: 0.01 } }))
    const text = JSON.parse(init.body as string).input as string
    const n = spoken.push(text)
    atOnce = Math.max(atOnce, ++going)
    try {
      await new Promise((r) => setTimeout(r, 5))
      const other = await instead(n, text, init.signal!)
      if (other) return other
      return new Response(new Uint8Array(wav(2 + n / 3)), { headers: { "x-generation-id": "g" } })
    } finally {
      going--
    }
  })
}
const noCredit = () => new Response("no credit", { status: 402 })

beforeEach(() => {
  vi.resetAllMocks()
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
  vi.stubEnv("OPENROUTER_API_KEY", "test-key")
  bucket = fakeBucket()
  model()
  voice()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("generateAudio", () => {
  it("speaks each chapter of the report that has lines, and stores the script with its sources", async () => {
    const empty = chapter(2, { sections: [{ key: "teaching", lines: [] }] })
    const { client, row, report, queries } = audioOf([chapter(1), empty, chapter(3, { title: "Is it stiff?" })])
    const before = structuredClone(report)
    expect(await generateWriteUp(client, RUN)).toBe("ready")

    const heading = (text: string) => ({ text, cites: [], heading: true })
    const content = contentOf(row)
    expect(content.chapters.map((c) => [c.title, c.lines])).toEqual([
      [
        "Part 1",
        [
          heading("Part 1."),
          line("Fact 1 is taught.", "f1-0"),
          heading("Tests and exercises."),
          line("Test 1, 2 times 10.", "f1-1"),
        ],
      ],
      [
        "Is it stiff?",
        [
          heading("Is it stiff?"),
          line("Fact 3 is taught.", "f3-0"),
          heading("Tests and exercises."),
          line("Test 3, 2 times 10.", "f3-1"),
        ],
      ],
    ])
    expect(spoken.sort()).toEqual(content.chapters.map((c) => c.lines.map((l) => l.text).join("\n\n")).sort())
    expect(content).toMatchObject({ report_generated_at: report.generated_at, fallback_lines: 0 })
    expect(row).toMatchObject({ status: "ready", draft: null, error: null })
    expect(row.cost_usd).toBeCloseTo(2 * (0.002 + 0.001 + 0.01), 10)
    expect(report).toEqual(before)
    for (const q of queries) expect(q.eq.business_id, q.table).toBe(BIZ)
  })

  it("the chapter times add up to the length of the file, and the pieces are gone", async () => {
    const { client, row } = audioOf([chapter(1), chapter(2), chapter(3)])
    expect(await generateAudio(client, RUN)).toBe("ready")
    const { audio_path, seconds, chapters } = contentOf(row)
    expect(audio_path).toBe(`${FOLDER}run-1.mp3`)
    expect(bucket.paths()).toEqual([audio_path])
    expect(bucket.saves.get(audio_path)!.contentType).toBe("audio/mpeg")

    const dir = mkdtempSync(join(tmpdir(), "study-audio-test-"))
    try {
      const mp3 = join(dir, "a.mp3")
      writeFileSync(mp3, bucket.saves.get(audio_path)!.data)
      const real = (await probeVideo(mp3)).seconds!
      expect(Math.abs(seconds - real)).toBeLessThan(0.1)
      // The three pieces last 2⅓, 2⅔ and 3 s, in whatever order they were asked for, with a second between chapters.
      expect(seconds).toBeCloseTo(10, 1)
    } finally {
      rmSync(dir, { recursive: true })
    }
    const lengths = new Map(spoken.map((text, i) => [text.split(".")[0], 2 + (i + 1) / 3]))
    let start = 0
    for (const c of chapters) {
      expect(c.start_seconds).toBeCloseTo(start, 1)
      start += lengths.get(c.title)! + 1
    }
  })

  it("asks for at most three pieces at once, and never puts two chapters in one", async () => {
    const { client } = audioOf([1, 2, 3, 4, 5, 6, 7].map((n) => chapter(n)))
    await generateAudio(client, RUN)
    expect(atOnce).toBe(3)
    expect(spoken).toHaveLength(7)
  })

  it.each([
    ["no report", (r: Row) => void (r.kind = "slides")],
    ["a report still being written for the first time", (r: Row) => void (r.content = null)],
    ["another business's report", (r: Row) => void (r.business_id = "biz-2")],
    ["a report with no lines", (r: Row) => void ((r.content as { modules: unknown[] }).modules = [])],
  ])("with %s: failed, saying so, and nothing is spent", async (_name, change) => {
    const { client, row, report } = audioOf([chapter(1)])
    change(report)
    expect(await generateAudio(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ error: REPORT_FIRST, content: null, cost_usd: 0 })
    expect(createMock).not.toHaveBeenCalled()
    expect(spoken).toEqual([])
  })

  it("is made although the report's files are gone: every line falls back to the report's words", async () => {
    const { client, row, tables } = audioOf([chapter(1)])
    tables.study_files.length = 0
    expect(await generateAudio(client, RUN)).toBe("ready")
    expect(contentOf(row).fallback_lines).toBe(1) // the other line came back as it was
    // The report's words, with only the symbol said.
    expect(contentOf(row).chapters[0].lines[3].text).toBe("Test 1, 2 times 10.")
  })

  it.each([
    ["fails", () => new Response("bad", { status: 400 })],
    ["is empty", () => new Response("", { headers: { "x-generation-id": "g" } })],
    ["is far too short", () => new Response(new Uint8Array(wav(0.2)), { headers: { "x-generation-id": "g" } })],
  ])("a piece that %s fails the whole thing, and the old audio still plays", async (_name, answer) => {
    const old = `${FOLDER}old.mp3`
    bucket = fakeBucket({ [old]: Buffer.from("old") })
    const content = { audio_path: old }
    const { client, row } = audioOf([chapter(1), chapter(2)], { content })
    voice((_n, text) => text.startsWith("Part 2") && answer())
    expect(await generateAudio(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ status: "failed", error: AUDIO_FAILED, content })
    expect(bucket.paths()).toContain(old)
    expect(bucket.paths().filter((p) => p.endsWith(".mp3"))).toEqual([old])
  })

  it("402 part-way: failed and the spend recorded; carrying on pays only for what is missing", async () => {
    const old = `${FOLDER}old.mp3`
    bucket = fakeBucket({ [old]: Buffer.from("old") })
    const { client, row } = audioOf(
      [1, 2, 3, 4, 5].map((n) => chapter(n)),
      { content: { audio_path: old } },
    )
    voice((n) => n === 4 && noCredit())
    expect(await generateAudio(client, RUN)).toBe("failed")
    expect(row.error).toBe(AI_BALANCE_EMPTY)
    const pieces = draftOf(row).chapters.flatMap((c) => c.pieces)
    // What was under way when the fourth was refused is finished and kept.
    expect(pieces.length).toBeGreaterThanOrEqual(3)
    expect(row.cost_usd).toBeCloseTo(5 * 0.003 + pieces.length * 0.01, 10)
    const first = row.cost_usd as number

    Object.assign(row, { status: "queued", run_token: "run-2" })
    const rewritten = model()
    voice()
    expect(await generateAudio(client, RUN_2)).toBe("ready")
    expect(rewritten()).toBe(0)
    expect(spoken).toHaveLength(5 - pieces.length)
    expect(row.cost_usd).toBeCloseTo(first + spoken.length * 0.01, 10)
    expect(contentOf(row).chapters.map((c) => c.title)).toEqual(["Part 1", "Part 2", "Part 3", "Part 4", "Part 5"])
    expect(bucket.paths()).toEqual([`${FOLDER}run-2.mp3`])
  })

  it("carrying on after the report was made again speaks the changed chapter again, and any piece that is gone", async () => {
    const { client, row, report } = audioOf([chapter(1), chapter(2), chapter(3), chapter(4)])
    voice((n) => n === 4 && noCredit())
    await generateAudio(client, RUN)
    const kept = draftOf(row).chapters.filter((c) => c.pieces.length)
    expect(kept).toHaveLength(3)
    await bucket.bucket.file(kept[2].pieces[0].path).delete()
    const changed = chapter(1)
    changed.sections[0].lines[0].text = "Fact 1 is taught again."
    const modules = (report.content as { modules: { chapters: unknown[] }[] }).modules
    modules[0].chapters[0] = changed

    Object.assign(row, { status: "queued", run_token: "run-2" })
    const rewritten = model()
    voice()
    expect(await generateAudio(client, RUN_2)).toBe("ready")
    expect(rewritten()).toBe(1)
    expect(spoken.map((t) => t.split(".")[0]).sort()).toEqual(["Part 1", "Part 3", "Part 4"])
    expect(contentOf(row).chapters[0].lines[1].text).toBe("Fact 1 is taught again.")
  })

  it("a failure while rewriting keeps the finished chapters, counts every cost, and speaks nothing", async () => {
    const { client, row } = audioOf([1, 2, 3, 4, 5].map((n) => chapter(n)))
    model((n) => {
      if (n === 4) throw error402()
    })
    expect(await generateAudio(client, RUN)).toBe("failed")
    expect(row.error).toBe(AI_BALANCE_EMPTY)
    const { chapters } = draftOf(row)
    expect(chapters.length).toBeGreaterThanOrEqual(3)
    expect(row.cost_usd).toBeCloseTo(chapters.length * 0.003, 10)
    expect(spoken).toEqual([])
  })

  it("after a failure starts nothing more, and counts what every one that failed had cost", async () => {
    const { client, row } = audioOf([1, 2, 3, 4, 5, 6, 7].map((n) => chapter(n)))
    const rewritten = model()
    const answer = createMock.getMockImplementation()!
    createMock.mockImplementation(async (body, opts) => {
      if (body.messages[0].content.includes("You check lines")) throw error402()
      return answer(body, opts)
    })
    expect(await generateAudio(client, RUN)).toBe("failed")
    expect(rewritten()).toBe(3)
    expect(row.cost_usd).toBeCloseTo(3 * 0.002, 10)
  })

  it("stops at the time limit, keeping what was made", async () => {
    const { client, row } = audioOf([chapter(1), chapter(2)])
    voice(
      (n, _text, signal) =>
        n === 2 && new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason), { once: true })),
    )
    expect(await generateAudio(client, RUN, 1_500)).toBe("failed")
    expect(row.error).toBe(WRITING_TOOK_TOO_LONG)
    expect(draftOf(row).chapters.flatMap((c) => c.pieces)).toHaveLength(1)
    expect(row.cost_usd).toBeCloseTo(2 * 0.003 + 0.01, 10)
    expect(vi.mocked(console.error).mock.calls.flat().join("\n")).toContain("1 speech request(s) of")
  })

  it("at the time limit, what is arriving is counted once each", async () => {
    const { client, row } = audioOf([1, 2, 3].map((n) => chapter(n)))
    voice(
      (_n, _text, signal) =>
        new Response(
          new ReadableStream({
            start: (c) => signal.addEventListener("abort", () => c.error(signal.reason), { once: true }),
          }),
          { headers: { "x-generation-id": "g" } },
        ),
    )
    expect(await generateAudio(client, RUN, 1_000)).toBe("failed")
    expect(row.error).toBe(WRITING_TOOK_TOO_LONG)
    expect(row.cost_usd).toBeCloseTo(3 * (0.003 + 0.01), 10)
  })

  it.each([
    [2, "ready"],
    [3, "failed"],
  ])("Storage refusing a paid piece %i times: %s, and it is never spoken twice", async (times, outcome) => {
    const { client, row } = audioOf([chapter(1)])
    const file = bucket.bucket.file
    let left = times
    bucket.bucket.file = (path, at) => {
      const real = file(path, at)
      const save: typeof real.save = async (...args) => {
        if (path.includes("/pieces/") && left-- > 0) throw new Error("bucket busy")
        return real.save(...args)
      }
      return { ...real, save }
    }
    expect(await generateAudio(client, RUN)).toBe(outcome)
    expect(spoken).toHaveLength(1)
    expect(row.cost_usd).toBeCloseTo(0.013, 10)
  })

  it("the tidy-up never touches a file that came after the list was made", async () => {
    const next = `${FOLDER}pieces/run-2-aa.flac`
    const { client } = audioOf([chapter(1)], {}, (q) => {
      if (q.payload?.status === "ready") void bucket.bucket.file(next).save("next run")
      return undefined
    })
    bucket.bucket.file(`${FOLDER}old.mp3`).save("old")
    expect(await generateAudio(client, RUN)).toBe("ready")
    expect(bucket.paths()).toEqual([next, `${FOLDER}run-1.mp3`])
  })

  it.each([
    ["replaced", (row: Row) => void Object.assign(row, { run_token: "run-2", draft: null })],
    ["deleted with its course", (row: Row) => void (row.id = "gone")],
  ])("a run %s while speaking writes nothing and leaves no file behind", async (_name, change) => {
    const { client, row } = audioOf([chapter(1)])
    voice(() => change(row))
    expect(await generateAudio(client, RUN)).toBe("skipped")
    expect(row).toMatchObject({ content: null, status: "generating" })
    expect(bucket.paths()).toEqual([])
  })

  it("a run replaced at its very last save takes its file away again", async () => {
    const c = audioOf([chapter(1)], {}, (q) => {
      if (q.payload?.status === "ready") c.row.run_token = "run-2"
      return undefined
    })
    expect(await generateAudio(c.client, RUN)).toBe("skipped")
    expect(bucket.paths().filter((p) => p.endsWith(".mp3"))).toEqual([])
  })

  it("is still ready when the old files cannot be removed", async () => {
    const { client, row } = audioOf([chapter(1)])
    bucket.bucket.getFiles = async () => {
      throw new Error("bucket down")
    }
    expect(await generateAudio(client, RUN)).toBe("ready")
    expect(row.status).toBe("ready")
  })

  it("the log has counts only", async () => {
    const { client } = audioOf([chapter(1)])
    await generateAudio(client, RUN)
    const logged = vi.mocked(console.log).mock.calls.map((c) => c.join(" "))
    expect(logged.join("\n")).not.toMatch(/Fact|Part 1|Test 1/)
    expect(logged[0]).toBe("[study] audio out-1, chapter 1 of 1: 2 lines, 0 kept the report's words")
  })
})
