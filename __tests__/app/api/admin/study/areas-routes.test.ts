// @vitest-environment node
// A body area of the coach's own: adding it costs money and looks through everything that is read, deleting it does not.
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  resetStudyRoute,
  expectGuards,
  req,
  params,
  auditFor,
  BIZ,
  COURSE,
  ID2,
  USER_ID,
} from "@/__tests__/helpers/study-route"

const listMock = vi.fn()
const addMock = vi.fn()
const deleteMock = vi.fn()
const passagesMock = vi.fn()
const filesMock = vi.fn()
const createMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-areas", () => ({
  listStudyAreas: (...a: unknown[]) => listMock(...a),
  addStudyArea: (...a: unknown[]) => addMock(...a),
  deleteStudyArea: (...a: unknown[]) => deleteMock(...a),
}))
vi.mock("@/lib/db/study-chunks", () => ({
  listStudyTopicPassages: (_db: unknown, ...a: unknown[]) => passagesMock(...a),
}))
vi.mock("@/lib/db/study-files", () => ({ listStudyFileSummaries: (...a: unknown[]) => filesMock(...a) }))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
// Only the model is faked: the prompt, the reading of its answer and the cost are the real ones.
vi.mock("@/lib/ai/openrouter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openrouter")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: (body: unknown) => createMock(body) } } }),
}))

import { GET, maxDuration, POST } from "@/app/api/admin/study/areas/route"
import { DELETE } from "@/app/api/admin/study/areas/[code]/route"
import { MAX_OWN_AREAS, STUDY_BODY_AREAS } from "@/lib/study/body-areas"
import { COST_CHANGED } from "@/lib/study/estimate"
import { TAG_LIMIT_MS } from "@/lib/study/tag-area"

const CODE = "own-0a1b2c3d"
const own = (n: number) => ({ code: `own-0000000${n.toString(16)}`, label: `Area ${n}` })
/** Letter I is the first area after the eight fixed ones. */
const fits = (places: number[]) => ({
  choices: [
    {
      message: {
        content: JSON.stringify(
          Object.fromEntries(
            Array.from({ length: 10 }, (_, i) => [
              i + 1,
              { about: "x", fits: places.includes(i + 1) ? ["B", "I"] : ["A"] },
            ]),
          ),
        ),
      },
      finish_reason: "stop",
    },
  ],
  usage: { cost: 0.002 },
})
const passage = (n: number, course_id = COURSE) => ({
  id: `p${n}`,
  course_id,
  file_id: "f1",
  position: n,
  text: `secret words ${n}`,
  body_areas: [],
})

const add = (body: unknown = { label: " Calf  and shin ", confirm: true, shownUsd: 1 }) =>
  POST(req("POST", "/areas", body), params())
const cost = () => GET(req("GET", "/areas"))
const remove = (code = CODE) => DELETE(req("DELETE", `/areas/${code}`), params({ code }))
const errorOf = async (res: Response) => (await res.json()).error

beforeEach(() => {
  resetStudyRoute()
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
  listMock.mockResolvedValue([...STUDY_BODY_AREAS])
  // The answer comes back in any order: the route puts them in the order of their file.
  passagesMock.mockResolvedValue([
    passage(3),
    passage(1),
    passage(2),
    ...[4, 5, 6, 7, 8, 9].map((n) => passage(n, ID2)),
  ])
  filesMock.mockResolvedValue([{ id: "f1", course_id: COURSE, module_id: null, status: "ready" }])
  addMock.mockImplementation(async (_b, label: string) => ({ code: CODE, label }))
  deleteMock.mockResolvedValue(true)
  createMock.mockResolvedValue(fits([1, 2, 3, 4]))
})

describe("GET /areas, what it costs", () => {
  expectGuards(cost, [listMock, passagesMock, filesMock])

  it("asks for this business only, and asks the model nothing", async () => {
    const res = await cost()
    expect(await res.json()).toEqual({ estimate: { usd: expect.any(Number), label: "less than $0.01" } })
    for (const reader of [listMock, passagesMock, filesMock]) expect(reader).toHaveBeenCalledWith(BIZ)
    expect(createMock).not.toHaveBeenCalled()
  })
})

describe("POST /areas", () => {
  expectGuards(add, [listMock, passagesMock, filesMock, createMock, addMock])

  it("has the time it needs", () => {
    expect(maxDuration * 1000).toBeGreaterThanOrEqual(TAG_LIMIT_MS + 30_000)
  })

  it("puts the passages about it in it, and says how many courses are about it", async () => {
    const res = await add()
    expect(res.status).toBe(201)
    // Three passages make the first course about it; one does not make the second.
    expect(await res.json()).toEqual({ area: { code: CODE, label: "Calf and shin" }, courses: 1 })
    expect(addMock).toHaveBeenCalledWith(BIZ, "Calf and shin", USER_ID, ["p1", "p2", "p3", "p4"])
    expect(res.headers.get("x-audit-area")).toBeNull()
    expect(auditFor("study.area_added")).toMatchObject({
      outcome: "success",
      target: { type: "study_area", id: CODE, label: "Calf and shin" },
      metadata: { cost_usd: 0.002, passages: 4, courses: 1 },
    })
  })

  it("adds it when nothing is read yet, and asks the model nothing", async () => {
    passagesMock.mockResolvedValue([])
    const res = await add()
    expect(await res.json()).toMatchObject({ courses: 0 })
    expect(addMock).toHaveBeenCalledWith(BIZ, "Calf and shin", USER_ID, [])
    expect(createMock).not.toHaveBeenCalled()
  })

  it.each([
    ["a fixed one", "  shoulder ", `You already have an area called "Shoulder".`],
    ["one of his own", "AREA  1", `You already have an area called "Area 1".`],
  ])("refuses the name of %s before anything is spent", async (_name, label, error) => {
    listMock.mockResolvedValue([...STUDY_BODY_AREAS, own(1)])
    const res = await add({ label, confirm: true, shownUsd: 1 })
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe(error)
    expect(createMock).not.toHaveBeenCalled()
  })

  it.each([
    ["no name", { label: " " }],
    ["one letter", { label: "a" }],
    ["a name that is too long", { label: "a".repeat(41) }],
    ["no yes to the cost", { confirm: false }],
    ["no cost shown", { shownUsd: undefined }],
  ])("refuses %s", async (_name, over) => {
    expect((await add({ label: "Calf", confirm: true, shownUsd: 1, ...over })).status).toBe(400)
    expect(createMock).not.toHaveBeenCalled()
  })

  it("both refuse when he has the most there can be", async () => {
    listMock.mockResolvedValue([...STUDY_BODY_AREAS, ...Array.from({ length: MAX_OWN_AREAS }, (_, n) => own(n))])
    for (const res of [await cost(), await add()]) {
      expect(res.status).toBe(409)
      expect(await errorOf(res)).toMatch(/^You have 12 areas of your own/)
    }
    expect(createMock).not.toHaveBeenCalled()
  })

  it("both wait for a file that is being read, and not for one that is still arriving", async () => {
    filesMock.mockResolvedValue([{ status: "processing" }])
    for (const res of [await cost(), await add()]) {
      expect(res.status).toBe(409)
      expect(await errorOf(res)).toMatch(/^Study is reading your files/)
    }
    filesMock.mockResolvedValue([{ status: "uploaded" }])
    expect((await cost()).status).toBe(200)
  })

  it("shows the new cost when it went up, and spends nothing", async () => {
    passagesMock.mockResolvedValue(
      Array.from({ length: 900 }, (_, n) => ({ ...passage(n), text: "word ".repeat(200) })),
    )
    const res = await add({ label: "Calf", confirm: true, shownUsd: 0.001 })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: COST_CHANGED, estimate: { usd: expect.any(Number) } })
    expect(createMock).not.toHaveBeenCalled()
  })

  it.each([
    [402, "The AI balance is empty, so the area was not added. Top it up, then try again."],
    [400, "Your files could not be looked through, so the area was not added. Try again."],
  ])("saves nothing on a %i, and logs nothing of what was sent", async (status, error) => {
    createMock.mockRejectedValue(Object.assign(new Error("secret words"), { status }))
    const res = await add()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(error)
    expect(addMock).not.toHaveBeenCalled()
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret")
    expect(auditFor("study.area_added")).toMatchObject({ outcome: "failure", metadata: { cost_usd: 0 } })
  })

  it("saves nothing when an answer could not be read, and records what was spent", async () => {
    createMock.mockResolvedValue({ choices: [{ message: { content: "Sorry" } }], usage: { cost: 0.002 } })
    const res = await add()
    expect(res.status).toBe(502)
    expect(addMock).not.toHaveBeenCalled()
    expect(auditFor("study.area_added")).toMatchObject({ metadata: { cost_usd: 0.004 } })
  })

  // Such a file was read without the new area, and nothing would ever put it in.
  it.each([
    ["is being read", { id: "f1", status: "processing", processed_at: "2026-12-01" }],
    ["was read again", { id: "f1", status: "ready", processed_at: "2026-12-27" }],
    ["is new and read", { id: "f2", status: "ready", processed_at: "2026-12-27" }],
  ])("adds nothing when a file %s since it looked, and records what was spent", async (_name, file) => {
    const before = [{ id: "f1", status: "ready", processed_at: "2026-12-01" }]
    filesMock.mockResolvedValueOnce(before).mockResolvedValueOnce([...before.filter((f) => f.id !== file.id), file])
    const res = await add()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toMatch(/^Study is reading your files/)
    expect(addMock).not.toHaveBeenCalled()
    expect(auditFor("study.area_added")).toMatchObject({ metadata: { cost_usd: 0.002 } })
  })

  it("does not mind a file that only arrived or went meanwhile", async () => {
    const read = { id: "f1", status: "ready", processed_at: "2026-12-01" }
    filesMock
      .mockResolvedValueOnce([read, { ...read, id: "f3" }])
      .mockResolvedValueOnce([read, { id: "f2", status: "uploaded", processed_at: null }])
    expect((await add()).status).toBe(201)
  })

  it("records what was spent when it could not be saved, and says that it was not added", async () => {
    addMock.mockRejectedValue(new Error("no connection"))
    const res = await add()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe("The area could not be saved, so it was not added. Try again.")
    expect(auditFor("study.area_added")).toMatchObject({ outcome: "failure", metadata: { cost_usd: 0.002 } })
  })

  it("says so when the same name was added meanwhile", async () => {
    addMock.mockResolvedValue(null)
    const res = await add()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe(`You already have an area called "Calf and shin".`)
    expect(auditFor("study.area_added")).toMatchObject({ metadata: { cost_usd: 0.002 } })
  })
})

describe("DELETE /areas/[code]", () => {
  expectGuards(remove, [deleteMock])

  it("deletes his own, in this business", async () => {
    expect((await remove()).status).toBe(204)
    expect(deleteMock).toHaveBeenCalledWith(BIZ, CODE)
    expect(auditFor("study.area_deleted")).toMatchObject({ target: { type: "study_area", id: CODE } })
  })

  it.each(["knee", "general", "own-", "own-0A1B2C3D", "own-0a1b2c3d4"])("knows no area of his own %j", async (code) => {
    expect((await remove(code)).status).toBe(404)
    expect(deleteMock).not.toHaveBeenCalled()
  })

  it("waits for a file that is being read: it would come back with the area that is gone", async () => {
    filesMock.mockResolvedValue([{ status: "processing" }])
    const res = await remove()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe("Study is reading your files at the moment. Delete the area when that is done.")
    expect(filesMock).toHaveBeenCalledWith(BIZ)
    expect(deleteMock).not.toHaveBeenCalled()
  })

  it("404s when it is gone already", async () => {
    deleteMock.mockResolvedValue(false)
    expect((await remove()).status).toBe(404)
  })
})
