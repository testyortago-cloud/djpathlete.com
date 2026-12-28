// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, auditFor, BIZ, ID, USER_ID } from "@/__tests__/helpers/study-route"

const contentMock = vi.fn()
const saveMock = vi.fn()
const deleteMock = vi.fn()
vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-outputs", () => ({ getStudyOutputContent: (...a: unknown[]) => contentMock(...a) }))
vi.mock("@/lib/db/study-line-flags", () => ({
  saveStudyLineFlag: (...a: unknown[]) => saveMock(...a),
  deleteStudyLineFlag: (...a: unknown[]) => deleteMock(...a),
}))

import { DELETE, PUT } from "@/app/api/admin/study/outputs/[id]/flags/route"

const LINE = "Hold it for 30 s."
const OVERVIEW = {
  course: null,
  modules: [{ sections: [{ key: "key_ideas", lines: [{ text: LINE, cites: ["p1"] }] }], dropped: 0 }],
}
const send = (method: "PUT" | "DELETE", body: unknown = { line: LINE }, id = ID) =>
  (method === "PUT" ? PUT : DELETE)(req(method, `/outputs/${id}/flags`, body) as never, params({ id }))

beforeEach(() => {
  resetStudyRoute()
  contentMock.mockResolvedValue({ content: OVERVIEW })
})

describe("PUT /outputs/[id]/flags", () => {
  expectGuards(() => send("PUT"), [contentMock, saveMock])

  it("saves the flag with its note, as whoever asks, and audits without the words of the course", async () => {
    expect((await send("PUT", { line: LINE, note: "  It is 45.  " })).status).toBe(204)
    expect(contentMock).toHaveBeenCalledWith(BIZ, ID)
    expect(saveMock.mock.calls).toEqual([[BIZ, ID, { line: LINE, note: "It is 45." }, USER_ID]])
    const audit = auditFor("study.line_flagged")
    expect(audit).toMatchObject({ outcome: "success", target: { type: "study_output", id: ID } })
    expect(JSON.stringify(audit)).not.toMatch(/Hold it|It is 45/)
  })

  it.each([[{ line: LINE }], [{ line: LINE, note: "" }], [{ line: LINE, note: "   " }]])(
    "keeps no note for %j",
    async (body) => {
      expect((await send("PUT", body)).status).toBe(204)
      expect(saveMock.mock.calls[0][2]).toEqual({ line: LINE, note: null })
    },
  )

  it("409s in plain words when the line is not in it any more, or there is no finished one", async () => {
    for (const [body, content] of [
      [{ line: "Hold it for 45 s." }, OVERVIEW],
      [{ line: LINE }, null],
    ]) {
      contentMock.mockResolvedValue({ content })
      const res = await send("PUT", body)
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: "This was made again since you opened it, and that line has changed." })
    }
    expect(saveMock).not.toHaveBeenCalled()
  })

  it("404s a write-up that is unknown or another business's", async () => {
    expect((await send("PUT", undefined, "nope")).status).toBe(404)
    expect(contentMock).not.toHaveBeenCalled()
    contentMock.mockResolvedValue(null)
    expect((await send("PUT")).status).toBe(404)
    expect(saveMock).not.toHaveBeenCalled()
  })

  it.each([[null], [{}], [{ line: "" }], [{ line: 4 }], [{ line: LINE, note: "x".repeat(501) }]])(
    "400s %j",
    async (body) => {
      expect((await send("PUT", body)).status).toBe(400)
      expect(saveMock).not.toHaveBeenCalled()
    },
  )
})

describe("DELETE /outputs/[id]/flags", () => {
  expectGuards(() => send("DELETE"), [deleteMock])

  it("takes the flag off for this business, and audits", async () => {
    expect((await send("DELETE")).status).toBe(204)
    expect(deleteMock.mock.calls).toEqual([[BIZ, ID, LINE]])
    expect(auditFor("study.line_unflagged")).toMatchObject({
      outcome: "success",
      target: { type: "study_output", id: ID },
    })
  })

  it("404s an id that is not one, and 400s without a line", async () => {
    expect((await send("DELETE", undefined, "nope")).status).toBe(404)
    expect((await send("DELETE", {})).status).toBe(400)
    expect(deleteMock).not.toHaveBeenCalled()
  })
})
