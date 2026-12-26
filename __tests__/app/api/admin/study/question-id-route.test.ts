// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  auditFor,
  authMock,
  BIZ,
  expectGuards,
  ID,
  params,
  recordAuditMock,
  req,
  resetStudyRoute,
  STAFF_NO_STUDY,
} from "@/__tests__/helpers/study-route"

const deleteMock = vi.fn()
vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-questions", () => ({ deleteStudyQuestion: (...a: unknown[]) => deleteMock(...a) }))

import { DELETE } from "@/app/api/admin/study/questions/[id]/route"

const send = (id = ID) => DELETE(req("DELETE", `/questions/${id}`), params({ id }))

beforeEach(() => {
  resetStudyRoute()
  deleteMock.mockResolvedValue(true)
})

describe("DELETE /questions/[id]", () => {
  expectGuards(() => send(), [deleteMock])

  it("deletes it for the resolved business, and writes one audit row, with only the id", async () => {
    expect((await send()).status).toBe(204)
    expect(deleteMock.mock.calls).toEqual([[BIZ, ID]])
    expect(recordAuditMock).toHaveBeenCalledTimes(1)
    expect(auditFor("study.question_deleted")).toMatchObject({
      category: "admin_write",
      outcome: "success",
      metadata: {},
    })
    expect(auditFor("study.question_deleted").target).toEqual({ type: "study_question", id: ID })
  })

  // What the data layer answers for another business's question, or one deleted in another tab.
  it("404s one that the data layer does not find, and audits that it failed", async () => {
    deleteMock.mockResolvedValue(false)
    expect((await send()).status).toBe(404)
    expect(auditFor("study.question_deleted")).toMatchObject({ outcome: "failure" })
  })

  it("404s a malformed id", async () => {
    expect((await send("nope")).status).toBe(404)
    expect(deleteMock).not.toHaveBeenCalled()
  })

  it("audits somebody who may not", async () => {
    authMock.mockResolvedValue(STAFF_NO_STUDY)
    await send()
    expect(auditFor("study.question_deleted")).toMatchObject({ outcome: "denied" })
  })
})
