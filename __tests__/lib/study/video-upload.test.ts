// @vitest-environment node
import { describe, it, expect, vi } from "vitest"
import { chunkAt, CHUNK_BYTES, nextOffset, retryWhileDown, uploadResumable, type Put } from "@/lib/study/video-upload"

const GB = 1024 ** 3
const STOPPED = "The upload stopped. Check your connection, then add the file again."

/** A file of any size without holding it: slice() remembers only where it was cut. */
const fileOf = (size: number) => ({ size, slice: (a: number, b: number) => ({ size: b - a }) }) as unknown as Blob

/** A clock that moves only when the upload sleeps. */
function clock() {
  let t = 0
  return { now: () => t, sleep: vi.fn(async (ms: number) => void (t += ms)) }
}

/**
 * A resumable session as Storage runs it: keeps what it has, ignores bytes it already has, refuses a gap, answers a
 * question ("bytes *" + "/total") with how far it is. `fault(call)` may break a call, before or after it is kept.
 */
function session(
  total: number,
  opts: { fault?: (n: number) => "lost" | "lost-after" | number | null; hideRange?: boolean } = {},
) {
  let have = 0
  let n = 0
  const sent: string[] = []
  const put: Put = async (_url, body, contentRange, onSent) => {
    sent.push(contentRange)
    const fault = opts.fault?.(++n) ?? null
    if (fault === "lost") throw new TypeError("network")
    if (typeof fault === "number") return { status: fault, range: null }
    const m = /^bytes (\d+)-(\d+)\//.exec(contentRange)
    if (m) {
      if (Number(m[1]) > have) return { status: 400, range: null }
      expect(body!.size).toBe(Number(m[2]) - Number(m[1]) + 1)
      onSent?.(body!.size)
      have = Math.max(have, Number(m[2]) + 1)
    }
    if (fault === "lost-after") throw new TypeError("network")
    if (have === total) return { status: 200, range: null }
    return { status: 308, range: have && !opts.hideRange ? `bytes=0-${have - 1}` : null }
  }
  return { put, sent, have: () => have }
}

describe("pieces", () => {
  it("cut a 5 GB file into 640 pieces of 8 MB that meet end to end", () => {
    const total = 5 * GB
    let offset = 0
    let n = 0
    while (offset < total) {
      const c = chunkAt(offset, total)
      expect(c.start).toBe(offset)
      expect(c.contentRange).toBe(`bytes ${c.start}-${c.end - 1}/${total}`)
      offset = c.end
      n++
    }
    expect([n, offset]).toEqual([640, total])
    expect(chunkAt(0, total).contentRange).toBe("bytes 0-8388607/5368709120")
    expect(CHUNK_BYTES % (256 * 1024)).toBe(0)
  })

  it("the last piece is only what is left", () => {
    expect(chunkAt(CHUNK_BYTES, CHUNK_BYTES + 10)).toEqual({
      start: CHUNK_BYTES,
      end: CHUNK_BYTES + 10,
      contentRange: "bytes 8388608-8388617/8388618",
    })
  })

  it("a 308's Range says where to carry on; none means from the start", () => {
    expect(nextOffset("bytes=0-8388607")).toBe(8388608)
    expect(nextOffset(null)).toBe(0)
    expect(nextOffset("nonsense")).toBe(0)
  })
})

describe("uploadResumable", () => {
  const total = CHUNK_BYTES * 2 + 5

  it("sends every piece in order and reports progress to 100", async () => {
    const s = session(total)
    const seen: number[] = []
    await uploadResumable("u", fileOf(total), (e) => seen.push(e.percent), { put: s.put, ...clock() })
    expect(s.sent).toEqual([
      `bytes 0-8388607/${total}`,
      `bytes 8388608-16777215/${total}`,
      `bytes 16777216-16777220/${total}`,
    ])
    expect(seen.at(-1)).toBe(100)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
  })

  it("after a dropped connection it asks how far it got, and carries on from there", async () => {
    const s = session(total, { fault: (n) => (n === 2 ? "lost" : null) })
    await uploadResumable("u", fileOf(total), undefined, { put: s.put, ...clock() })
    expect(s.sent.slice(1, 4)).toEqual([
      `bytes 8388608-16777215/${total}`,
      `bytes */${total}`,
      `bytes 8388608-16777215/${total}`,
    ])
  })

  it("a piece that arrived, with only its answer lost, is not sent again; nor is the last one", async () => {
    const s = session(total, { fault: (n) => (n === 2 || n === 4 ? "lost-after" : null) })
    await uploadResumable("u", fileOf(total), undefined, { put: s.put, ...clock() })
    expect(s.sent.filter((r) => !r.includes("*"))).toHaveLength(3)
    expect(s.have()).toBe(total)
  })

  it("a busy server (503) is tried again", async () => {
    const s = session(total, { fault: (n) => (n === 1 ? 503 : null) })
    await uploadResumable("u", fileOf(total), undefined, { put: s.put, ...clock() })
    expect(s.have()).toBe(total)
  })

  it("when the browser may not read Range, it still finishes and does not go back to the start", async () => {
    const s = session(total, { hideRange: true, fault: (n) => (n === 2 ? "lost" : null) })
    await uploadResumable("u", fileOf(total), undefined, { put: s.put, ...clock() })
    expect(s.sent.filter((r) => r.startsWith("bytes 0-"))).toHaveLength(1)
    expect(s.have()).toBe(total)
  })

  it("gives up with the plain message after about 10 minutes with nothing getting through", async () => {
    const s = session(total, { fault: (n) => (n > 1 ? "lost" : null) })
    const c = clock()
    await expect(uploadResumable("u", fileOf(total), undefined, { put: s.put, ...c })).rejects.toThrow(STOPPED)
    expect(c.now()).toBeGreaterThanOrEqual(10 * 60_000)
    expect(c.now()).toBeLessThan(11 * 60_000)
  })

  it("keeps going as long as part of each broken piece is kept, however long it takes", async () => {
    const size = 1024 ** 3
    const kept = 5 * 1024 * 1024
    let have = 0
    // Every piece breaks after 5 MB of it is in; only the "how far" answer tells. Each break costs 8 s.
    const c = clock()
    const put: Put = async (_url, _body, contentRange) => {
      const m = /^bytes (\d+)-(\d+)\//.exec(contentRange)
      if (m) {
        expect(Number(m[1])).toBe(have)
        have = Math.min(have + kept, size)
        await c.sleep(8000)
        throw new TypeError("network")
      }
      return have === size ? { status: 200, range: null } : { status: 308, range: `bytes=0-${have - 1}` }
    }
    await uploadResumable("u", fileOf(size), undefined, { put, ...c })
    expect(have).toBe(size)
    expect(c.now()).toBeGreaterThan(20 * 60_000)
    expect(Math.max(...c.sleep.mock.calls.map(([ms]) => ms))).toBe(8000) // the wait never grew
  })

  it("a session that is gone stops at once", async () => {
    const c = clock()
    const s = session(total, { fault: () => 410 })
    await expect(uploadResumable("u", fileOf(total), undefined, { put: s.put, ...c })).rejects.toThrow(STOPPED)
    expect(c.sleep).not.toHaveBeenCalled()
  })
})

describe("retryWhileDown", () => {
  const failing = (status: number) => Object.assign(new Error("no"), { status })

  it("waits out a network error and a server error", async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(failing(500))
      .mockRejectedValueOnce(failing(504))
      .mockResolvedValue("ok")
    expect(await retryWhileDown(fn, clock())).toBe("ok")
    expect(fn).toHaveBeenCalledTimes(4)
  })

  it.each([400, 401, 404, 409])("passes a %i straight on", async (status) => {
    const fn = vi.fn().mockRejectedValue(failing(status))
    await expect(retryWhileDown(fn, clock())).rejects.toMatchObject({ status })
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it("stops after about 2 minutes", async () => {
    const c = clock()
    await expect(retryWhileDown(vi.fn().mockRejectedValue(failing(503)), c)).rejects.toMatchObject({ status: 503 })
    expect(c.now()).toBeGreaterThanOrEqual(2 * 60_000)
    expect(c.now()).toBeLessThan(3 * 60_000)
  })
})
