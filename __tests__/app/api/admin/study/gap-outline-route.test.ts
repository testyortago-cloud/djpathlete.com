// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  ADMIN,
  auditFor,
  authMock,
  BIZ,
  COURSE,
  expectGuards,
  ID,
  params,
  req,
  resetStudyRoute,
  STAFF_STUDY,
} from "@/__tests__/helpers/study-route"

const readMock = vi.fn()
const markMock = vi.fn()
const filesMock = vi.fn()
const embedMock = vi.fn()
const matchMock = vi.fn()
const writerMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/db/study-questions", () => ({
  getStudyGapQuestion: (...a: unknown[]) => readMock(...a),
  markStudyGapDrafted: (...a: unknown[]) => markMock(...a),
}))
vi.mock("@/lib/db/study-files", () => ({ listStudyFileSummaries: (...a: unknown[]) => filesMock(...a) }))
vi.mock("@/lib/db/study-chunks", () => ({ matchStudyChunks: (_db: unknown, ...a: unknown[]) => matchMock(...a) }))
vi.mock("@/lib/ai/embeddings", () => ({ embedText: (...a: unknown[]) => embedMock(...a) }))
// Only the model is faked: which passages are picked and what is thrown out of its answer are the real ones.
vi.mock("@/lib/ai/openrouter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openrouter")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: (...a: unknown[]) => writerMock(...a) } } }),
}))

import { maxDuration, POST } from "@/app/api/admin/study/gaps/[id]/outline/route"
import { OUTLINE_LIMIT_MS, SEARCH_LIMIT_MS } from "@/lib/study/post-outline"

const QUESTION = "How long until Marcus can throw again?"
const PASSAGE = "Throwing starts with an easy toss on flat ground."
const PROMPT = `Throwing after surgery: what to know

Cover these points:
- What the elbow has to take
- How a return is staged
- The signs that it is too soon`
const ACTION = "study.gap_outline_made"

const draft = (id = ID) => POST(req("POST", `/gaps/${id}/outline`), params({ id }))
const errorOf = async (res: Response) => (await res.json()).error
const answer = (json: object, cost: number) => ({
  choices: [{ message: { content: JSON.stringify(json) } }],
  usage: { cost },
})
const OUTLINE = {
  title: "Throwing after surgery: what to know",
  points: ["What the elbow has to take", "How a return is staged", "The signs that it is too soon"],
}
const fails = (status?: number) => async () => {
  throw Object.assign(new Error(`secret words about ${QUESTION}`), { status })
}
const sentToModel = () => JSON.stringify(writerMock.mock.calls.map(([body]) => body))
const logged = () => JSON.stringify([console.log, console.warn, console.error].map((m) => vi.mocked(m).mock.calls))
const spentNothing = () => {
  for (const paid of [embedMock, writerMock]) expect(paid).not.toHaveBeenCalled()
  expect(markMock).not.toHaveBeenCalled()
}

let userId: string
beforeEach(() => {
  resetStudyRoute()
  // Somebody new each time, because the limit counts per person for as long as the module lives.
  userId = crypto.randomUUID()
  authMock.mockResolvedValue({ user: { ...ADMIN.user, id: userId } })
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
  readMock.mockResolvedValue(QUESTION)
  filesMock.mockResolvedValue([
    { id: "f1", course_id: COURSE, status: "ready" },
    { id: "f2", course_id: COURSE, status: "processing" },
  ])
  embedMock.mockResolvedValue([0.1, 0.2])
  matchMock.mockResolvedValue([
    { id: "p1", course_id: COURSE, file_id: "f1", text: PASSAGE, similarity: 0.5 },
    { id: "p2", course_id: COURSE, file_id: "f2", text: "From a file being read.", similarity: 0.5 },
  ])
  writerMock.mockResolvedValue(answer(OUTLINE, 0.001))
})
afterEach(() => vi.useRealTimers())

describe("POST /gaps/[id]/outline", () => {
  expectGuards(() => draft(), [readMock, embedMock, writerMock, markMock])

  it("403s staff who may not open the blog, before anything is read, and lets in those who may", async () => {
    authMock.mockResolvedValue({ user: { ...STAFF_STUDY.user, id: userId } })
    expect((await draft()).status).toBe(403)
    expect(readMock).not.toHaveBeenCalled()
    spentNothing()
    expect(auditFor(ACTION)).toMatchObject({ outcome: "denied" })
    authMock.mockResolvedValue({ user: { ...STAFF_STUDY.user, id: userId, permissions: { study: true, blog: true } } })
    expect((await draft()).status).toBe(200)
  })

  it("answers with the text for the blog writer, and marks the gap", async () => {
    const res = await draft()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ prompt: PROMPT })
    expect([...res.headers.keys()]).toEqual(["content-type"])
    expect(readMock.mock.calls).toEqual([[BIZ, ID]])
    expect(markMock.mock.calls).toEqual([[BIZ, ID]])
  })

  it("gives the model the question, and the passages of this business's files that are ready", async () => {
    await draft()
    expect(filesMock).toHaveBeenCalledWith(BIZ)
    expect(embedMock).toHaveBeenCalledWith(QUESTION)
    expect(matchMock).toHaveBeenCalledWith(BIZ, expect.objectContaining({ embedding: [0.1, 0.2], areas: [] }))
    expect(sentToModel()).toContain(QUESTION)
    expect(sentToModel()).toContain(PASSAGE)
    expect(sentToModel()).not.toContain("From a file being read.")
  })

  it("puts the cost and whether there were passages on the audit row, and nothing of the question", async () => {
    writerMock.mockResolvedValueOnce(answer({ title: "", points: [] }, 0.002))
    await draft()
    expect(auditFor(ACTION)).toMatchObject({
      category: "admin_write",
      outcome: "success",
      target: { type: "study_gap", id: ID },
    })
    expect(auditFor(ACTION).metadata).toEqual({ cost_usd: expect.closeTo(0.003), with_passages: true })
    expect(JSON.stringify(auditFor(ACTION))).not.toContain("Marcus")
  })
})

describe("what stops it before anything is paid for", () => {
  // What the data layer answers for another business's gap, a dismissed one and a question that is no gap.
  it("404s a gap that the data layer does not find, in words that say what to do", async () => {
    readMock.mockResolvedValue(null)
    const res = await draft()
    expect(res.status).toBe(404)
    expect(await errorOf(res)).toBe("This question is not on your list any more. Refresh the page.")
    spentNothing()
  })

  it("404s a malformed id", async () => {
    expect((await draft("nope")).status).toBe(404)
    expect(readMock).not.toHaveBeenCalled()
    spentNothing()
  })

  it("429s the 21st in 10 minutes of one person, not of another, and lets them go on after", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-19T10:00:00Z"), toFake: ["Date"] })
    for (let i = 0; i < 20; i++) expect((await draft()).status).toBe(200)
    const res = await draft()
    expect(res.status).toBe(429)
    expect(await errorOf(res)).toBe("That is a lot of outlines at once. Wait 10 minutes, then try again.")
    expect(writerMock).toHaveBeenCalledTimes(20)
    authMock.mockResolvedValue({ user: { ...ADMIN.user, id: crypto.randomUUID() } })
    expect((await draft()).status).toBe(200)
    authMock.mockResolvedValue({ user: { ...ADMIN.user, id: userId } })
    vi.setSystemTime(new Date("2026-12-19T10:10:01Z"))
    expect((await draft()).status).toBe(200)
  })
})

describe("without passages", () => {
  const fromTheQuestionAlone = async () => {
    const res = await draft()
    expect(await res.json()).toEqual({ prompt: PROMPT })
    expect(sentToModel()).toContain(QUESTION)
    expect(sentToModel()).not.toContain("<passage>")
    expect(auditFor(ACTION).metadata).toMatchObject({ with_passages: false })
  }

  it("works from the question alone when no file has been read, and pays for no search", async () => {
    filesMock.mockResolvedValue([{ id: "f2", course_id: COURSE, status: "processing" }])
    await fromTheQuestionAlone()
    expect(embedMock).not.toHaveBeenCalled()
  })

  it.each([
    ["the list of files", filesMock],
    ["the embedding", embedMock],
    ["the search", matchMock],
  ])("goes on when %s fails, and logs that without the words", async (_what, broken) => {
    broken.mockImplementation(fails(500))
    await fromTheQuestionAlone()
    expect(logged()).toContain("500")
    expect(logged()).not.toContain("secret words")
    expect(logged()).not.toContain("Marcus")
  })

  it("goes on when the search takes too long, so that there is time left for the model", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    embedMock.mockReturnValue(new Promise(() => {}))
    const going = fromTheQuestionAlone()
    await vi.advanceTimersByTimeAsync(SEARCH_LIMIT_MS - 1)
    expect(writerMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await going
    expect(writerMock).toHaveBeenCalledTimes(1)
  })
})

describe("a failure", () => {
  const FAILED = "Something went wrong writing the outline. Press Draft a post again."
  const EMPTY = "The AI balance is empty. Top it up, then press Try again."

  it("in the embedding because the balance is empty stops it: the model would not answer either", async () => {
    embedMock.mockImplementation(fails(402))
    const res = await draft()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(EMPTY)
    expect(writerMock).not.toHaveBeenCalled()
    expect(markMock).not.toHaveBeenCalled()
    expect(auditFor(ACTION)).toMatchObject({ outcome: "failure", metadata: { cost_usd: 0 } })
  })

  it.each([
    [402, EMPTY],
    [400, FAILED],
  ])(
    "of the model with a %i leaves the gap as it was, and what was spent is on the audit row",
    async (status, error) => {
      writerMock.mockResolvedValueOnce(answer({ points: [] }, 0.002)).mockImplementation(fails(status))
      const res = await draft()
      expect(res.status).toBe(502)
      expect(await errorOf(res)).toBe(error)
      expect(markMock).not.toHaveBeenCalled()
      expect(auditFor(ACTION)).toMatchObject({
        outcome: "failure",
        metadata: { cost_usd: 0.002, with_passages: true },
      })
      expect(logged()).toContain(String(status))
      for (const words of ["secret words", "Marcus"]) {
        expect(logged()).not.toContain(words)
        expect(JSON.stringify(auditFor(ACTION))).not.toContain(words)
      }
    },
  )

  it("twice to write an outline that can stand is one too", async () => {
    writerMock.mockResolvedValue(answer({ ...OUTLINE, title: "Throwing after 12 weeks" }, 0.001))
    const res = await draft()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(FAILED)
    expect(markMock).not.toHaveBeenCalled()
    expect(auditFor(ACTION).metadata).toMatchObject({ cost_usd: 0.002 })
  })

  it("to be in time says so", async () => {
    const limit = new AbortController()
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal)
    writerMock.mockImplementation(async (_body, { signal }: { signal: AbortSignal }) => {
      limit.abort(new DOMException("secret words", "TimeoutError"))
      throw signal.reason
    })
    const res = await draft()
    expect(timeout).toHaveBeenCalledExactlyOnceWith(OUTLINE_LIMIT_MS)
    timeout.mockRestore()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe("This took too long. Press Draft a post again.")
    expect(markMock).not.toHaveBeenCalled()
  })

  it("to save the status is logged, and he still gets the outline: it is paid for", async () => {
    markMock.mockImplementation(fails())
    const res = await draft()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ prompt: PROMPT })
    expect(logged()).toContain("saving")
    expect(logged()).not.toContain("Marcus")
    expect(auditFor(ACTION)).toMatchObject({ outcome: "success", metadata: { cost_usd: 0.001 } })
  })
})

it("the route's time holds the search and the model at their slowest, with 5 s to read and save", () => {
  expect(maxDuration).toBe(60)
  expect(OUTLINE_LIMIT_MS).toBe(45_000)
  expect((SEARCH_LIMIT_MS + OUTLINE_LIMIT_MS) / 1000).toBeLessThanOrEqual(maxDuration - 5)
})
