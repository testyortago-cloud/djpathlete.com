// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  resetStudyRoute,
  expectGuards,
  req,
  params,
  auditFor,
  BIZ,
  COURSE,
  ID,
  USER_ID,
} from "@/__tests__/helpers/study-route"

const addMock = vi.fn()
const keepMock = vi.fn()
const removeMock = vi.fn()
const listMock = vi.fn()
const saveMock = vi.fn()
const passagesMock = vi.fn()
const filesMock = vi.fn()
const createMock = vi.fn()
const tidyMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
const OWN_AREA = vi.hoisted(() => ({ code: "own-0a1b2c3d", label: "Calf and shin" }) as const)
vi.mock("@/lib/db/study-areas", async () => {
  const { STUDY_BODY_AREAS } = await import("@/lib/study/body-areas")
  return { listStudyAreas: async () => [...STUDY_BODY_AREAS, OWN_AREA] }
})
vi.mock("@/lib/db/study-topics", () => ({
  addStudyTopic: (...a: unknown[]) => addMock(...a),
  keepStudyTopic: (...a: unknown[]) => keepMock(...a),
  removeStudyTopic: (...a: unknown[]) => removeMock(...a),
  listStudyTopics: (...a: unknown[]) => listMock(...a),
  saveSuggestedTopics: (...a: unknown[]) => saveMock(...a),
}))
vi.mock("@/lib/db/study-chunks", () => ({
  listStudyTopicPassages: (_db: unknown, ...a: unknown[]) => passagesMock(...a),
}))
vi.mock("@/lib/db/study-files", () => ({
  listStudyFileSummaries: (...a: unknown[]) => filesMock(...a),
}))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
// Only the model is faked: the groups, the cost and the checks are the real ones.
vi.mock("@/lib/ai/openrouter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openrouter")>()),
  getOpenRouterClient: () => ({
    chat: {
      completions: {
        create: (body: { model: string }) => (body.model.includes("sonnet") ? tidyMock(body) : createMock(body)),
      },
    },
  }),
}))

import { POST as ADD } from "@/app/api/admin/study/topics/route"
import { DELETE, PATCH } from "@/app/api/admin/study/topics/[id]/route"
import { GET as COST, maxDuration, POST as SUGGEST } from "@/app/api/admin/study/topics/suggest/route"
import { LONGEST_RUN_MS } from "@/lib/study/suggest-topics"

const topic = { id: ID, title: "Hamstring strain", body_area: "hamstring", status: "kept", course_ids: [] }
const errorOf = async (res: Response) => (await res.json()).error

beforeEach(() => {
  resetStudyRoute()
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
})

describe("POST /topics", () => {
  const add = (body: unknown = { title: " hamstring  strain ", body_area: "hamstring" }) =>
    ADD(req("POST", "/topics", body), params())
  beforeEach(() => void addMock.mockResolvedValue({ topic, result: "added" }))
  expectGuards(() => add(), [addMock])

  it("adds it with its spacing cleaned, and audits it", async () => {
    const res = await add()
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ topic, restored: false })
    expect(addMock).toHaveBeenCalledWith(BIZ, { title: "hamstring strain", body_area: "hamstring" }, USER_ID)
    expect(auditFor("study.topic_added")).toMatchObject({
      outcome: "success",
      target: { type: "study_topic", id: ID },
      metadata: { change: "topic_added" },
    })
  })

  it("takes an area of his own, and refuses one that he deleted", async () => {
    expect((await add({ title: "Calf strain", body_area: OWN_AREA.code })).status).toBe(201)
    addMock.mockClear()
    expect((await add({ title: "Calf strain", body_area: "own-ffffffff" })).status).toBe(404)
    expect(addMock).not.toHaveBeenCalled()
  })

  it("says when a removed one came back", async () => {
    addMock.mockResolvedValue({ topic, result: "restored" })
    const res = await add()
    expect(res.status).toBe(200)
    expect((await res.json()).restored).toBe(true)
  })

  it.each([
    ["kept", `"Hamstring strain" is already in your list.`],
    ["suggested", `"Hamstring strain" is already in your list, as a suggestion. Press Keep next to it.`],
  ])("409s one that is already there as %s", async (status, error) => {
    addMock.mockResolvedValue({ topic: { ...topic, status }, result: "exists" })
    const res = await add()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe(error)
  })

  it.each([[null], [{ title: "  " }], [{ title: "a".repeat(121) }], [{ title: "x", body_area: "calf" }]])(
    "400s %j, adding nothing",
    async (body) => {
      expect((await add(body)).status).toBe(400)
      expect(addMock).not.toHaveBeenCalled()
    },
  )
})

describe("PATCH and DELETE /topics/[id]", () => {
  const keep = (id = ID, body: unknown = { status: "kept" }) =>
    PATCH(req("PATCH", `/topics/${id}`, body), params({ id }))
  const remove = (id = ID) => DELETE(req("DELETE", `/topics/${id}`), params({ id }))
  beforeEach(() => {
    keepMock.mockResolvedValue(topic)
    removeMock.mockResolvedValue(topic)
  })
  expectGuards(() => keep(), [keepMock])
  expectGuards(() => remove(), [removeMock])

  it("keeps and removes for the resolved business, and audits both", async () => {
    expect((await keep()).status).toBe(200)
    expect((await remove()).status).toBe(204)
    expect(keepMock).toHaveBeenCalledWith(BIZ, ID)
    expect(removeMock).toHaveBeenCalledWith(BIZ, ID)
    expect(auditFor("study.topic_kept")).toMatchObject({ target: { type: "study_topic", id: ID } })
    expect(auditFor("study.topic_removed")).toMatchObject({ target: { type: "study_topic", id: ID } })
  })

  it("404s another business's topic, and a malformed id", async () => {
    keepMock.mockResolvedValue(null)
    removeMock.mockResolvedValue(null)
    expect([(await keep()).status, (await remove()).status]).toEqual([404, 404])
    vi.clearAllMocks()
    expect([(await keep("nope")).status, (await remove("nope")).status]).toEqual([404, 404])
    expect(keepMock).not.toHaveBeenCalled()
    expect(removeMock).not.toHaveBeenCalled()
  })

  it("400s any other change", async () => {
    expect((await keep(ID, { status: "dismissed" })).status).toBe(400)
    expect(keepMock).not.toHaveBeenCalled()
  })
})

describe("/topics/suggest", () => {
  const cost = () => COST(req("GET", "/topics/suggest"))
  const suggest = (body: unknown = { confirm: true, shownUsd: 1 }) =>
    SUGGEST(req("POST", "/topics/suggest", body), params())
  const passage = (n: number, area: string) => ({
    id: `p${n}`,
    course_id: COURSE,
    file_id: "f1",
    position: n,
    text: "secret words",
    body_areas: [area],
  })
  const found = (title: string) => ({
    choices: [{ message: { content: JSON.stringify({ topics: [{ title, passages: [1] }] }) } }],
    usage: { cost: 0.002 },
  })
  const tidied = (topics: object[], more = {}) => ({
    choices: [{ message: { content: JSON.stringify({ topics, ...more }) } }],
    usage: { cost: 0.01 },
  })
  /** The knee group answers; the hip group does what it is told. */
  const hip = (reply: () => unknown) =>
    createMock.mockImplementation(async (body: { messages: { content: string }[] }) =>
      body.messages[0].content.includes("about: Knee.") ? found("Jumper's knee") : reply(),
    )
  const fails = (status: number) => () => {
    throw Object.assign(new Error("secret words"), { status })
  }
  beforeEach(() => {
    passagesMock.mockResolvedValue([passage(1, "knee"), passage(2, "hip")])
    filesMock.mockResolvedValue([{ id: "f1", course_id: COURSE, module_id: null, status: "ready" }])
    listMock.mockResolvedValue([{ ...topic, status: "dismissed" }])
    saveMock.mockImplementation(async (_b, topics: unknown[]) => ({ saved: topics.length, failed: 0 }))
    tidyMock.mockImplementation(async () => tidied([{ candidate: 1 }, { candidate: 2 }]))
    hip(() => found("Groin strain"))
  })
  expectGuards(() => cost(), [passagesMock, filesMock, listMock])
  expectGuards(() => suggest(), [passagesMock, filesMock, listMock, saveMock, createMock])

  it("GET answers the cost, and asks the model nothing", async () => {
    const res = await cost()
    expect(await res.json()).toEqual({
      estimate: { usd: expect.any(Number), label: expect.stringMatching(/^up to about \$0\.0\d$/) },
    })
    expect(passagesMock).toHaveBeenCalledWith(BIZ)
    expect(listMock).toHaveBeenCalledWith(BIZ)
    expect(createMock).not.toHaveBeenCalled()
  })

  it("saves what was found, and puts the cost on the audit row, not in the answer", async () => {
    const res = await suggest()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ added: 2, problem: null })
    expect(res.headers.get("x-audit-topics")).toBeNull()
    expect(saveMock).toHaveBeenCalledWith(
      BIZ,
      [
        { title: "Jumper's knee", body_area: "knee", course_ids: [COURSE] },
        { title: "Groin strain", body_area: "hip", course_ids: [COURSE] },
      ],
      USER_ID,
    )
    expect(auditFor("study.topics_suggested")).toMatchObject({
      outcome: "success",
      metadata: { cost_usd: 0.014, added: 2, not_saved: 0, areas: 2, areas_failed: 0 },
    })
  })

  it("never saves a removed title again, and tells the model about it", async () => {
    hip(() => found("HAMSTRING  strain"))
    expect((await (await suggest()).json()).added).toBe(1)
    expect(createMock.mock.calls[0][0].messages[0].content).toContain("Hamstring strain")
  })

  it.each([
    [500, "Some areas could not be read: Hip and groin. Press Try again."],
    [402, "Some areas could not be read: Hip and groin. The AI balance is empty. Top it up, then press Try again."],
  ])("after a %i on one area, saves the other and says so", async (status, problem) => {
    hip(fails(status))
    const res = await suggest()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ added: 1, problem })
    expect(auditFor("study.topics_suggested")).toMatchObject({ metadata: { cost_usd: 0.012, areas_failed: 1 } })
  })

  it.each([
    [500, "Your courses could not be read for topics. Press Try again."],
    [402, "The AI balance is empty. Top it up, then press Try again."],
  ])("502s when every area failed with a %i", async (status, error) => {
    createMock.mockImplementation(async () => fails(status)())
    const res = await suggest()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(error)
    expect(saveMock).not.toHaveBeenCalled()
  })

  it("says when there is nothing new, which is not a problem", async () => {
    tidyMock.mockImplementation(async () => tidied([], { nothing_new: true }))
    const res = await suggest()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ added: 0, problem: null })
  })

  it.each([
    [500, "The topics could not be finished. Press Try again."],
    [402, "The topics could not be finished. The AI balance is empty. Top it up, then press Try again."],
  ])("saves nothing when the tidying fails with a %i, says so, and records what was spent", async (status, error) => {
    tidyMock.mockImplementation(async () => fails(status)())
    const res = await suggest()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(error)
    expect(saveMock).not.toHaveBeenCalled()
    expect(auditFor("study.topics_suggested")).toMatchObject({ outcome: "failure", metadata: { cost_usd: 0.004 } })
  })

  it("records what was spent when none could be saved", async () => {
    saveMock.mockResolvedValue({ saved: 0, failed: 2 })
    const res = await suggest()
    expect(res.status).toBe(500)
    expect(await errorOf(res)).toBe("The topics could not be saved. Press Try again.")
    expect(auditFor("study.topics_suggested")).toMatchObject({
      outcome: "failure",
      metadata: { cost_usd: 0.014, added: 0, not_saved: 2 },
    })
  })

  it("says how many were saved and how many were not", async () => {
    saveMock.mockResolvedValue({ saved: 1, failed: 1 })
    const res = await suggest()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ added: 1, problem: "1 topic could not be saved. Press Try again." })
    expect(auditFor("study.topics_suggested")).toMatchObject({ metadata: { added: 1, not_saved: 1 } })
  })

  it("the calls at their slowest leave the route 20 s to read and save", () => {
    expect(LONGEST_RUN_MS / 1000).toBeLessThanOrEqual(maxDuration - 20)
  })

  // A file being read again, or that failed, can still have passages from before. They are not what the course says now.
  it("suggests only from files that are read", async () => {
    passagesMock.mockResolvedValue([
      passage(1, "knee"),
      { ...passage(2, "hip"), file_id: "f2" },
      { ...passage(3, "hip"), file_id: "f3" },
    ])
    filesMock.mockResolvedValue([
      { id: "f1", course_id: COURSE, module_id: null, status: "ready" },
      { id: "f2", course_id: COURSE, module_id: null, status: "processing" },
      { id: "f3", course_id: COURSE, module_id: null, status: "failed" },
    ])
    expect(await (await suggest()).json()).toEqual({ added: 1, problem: null })
    expect(filesMock).toHaveBeenCalledWith(BIZ)
    expect(createMock).toHaveBeenCalledTimes(1)
    expect(createMock.mock.calls[0][0].messages[0].content).toContain("about: Knee.")
    expect(saveMock).toHaveBeenCalledWith(
      BIZ,
      [{ title: "Jumper's knee", body_area: "knee", course_ids: [COURSE] }],
      USER_ID,
    )
  })

  it("409s when only files that are not read have passages", async () => {
    filesMock.mockResolvedValue([{ id: "f1", course_id: COURSE, module_id: null, status: "processing" }])
    for (const res of [await cost(), await suggest()]) {
      expect(res.status).toBe(409)
      expect(await errorOf(res)).toBe("None of your files have been read yet. Read a course's files first.")
    }
    expect(createMock).not.toHaveBeenCalled()
  })

  it("409s with nothing read, for the cost and for the run", async () => {
    passagesMock.mockResolvedValue([])
    for (const res of [await cost(), await suggest()]) {
      expect(res.status).toBe(409)
      expect(await errorOf(res)).toBe("None of your files have been read yet. Read a course's files first.")
    }
    expect(createMock).not.toHaveBeenCalled()
  })

  it.each([[null], [{ shownUsd: 1 }], [{ confirm: true }], [{ confirm: true, shownUsd: -1 }]])(
    "400s %j, and spends nothing",
    async (body) => {
      expect((await suggest(body)).status).toBe(400)
      expect(createMock).not.toHaveBeenCalled()
    },
  )

  it("409s when it would now cost a cent more than was shown", async () => {
    const long = "word ".repeat(80)
    passagesMock.mockResolvedValue(
      Array.from({ length: 2400 }, (_, i) => ({ ...passage(i, ["knee", "hip", "back", "neck"][i % 4]), text: long })),
    )
    const { estimate } = await (await cost()).json()
    expect(estimate.usd).toBeGreaterThan(0.011)
    const res = await suggest({ confirm: true, shownUsd: estimate.usd - 0.01 })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: "Something has changed since you opened this. Press the button again to go ahead.",
      estimate,
    })
    expect(createMock).not.toHaveBeenCalled()
  })
})
