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

const setMock = vi.fn()
vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-questions", () => ({ setStudyGapStatus: (...a: unknown[]) => setMock(...a) }))

import { PATCH } from "@/app/api/admin/study/gaps/[id]/route"

const send = (body: unknown = { status: "dismissed" }, id = ID) =>
  PATCH(req("PATCH", `/gaps/${id}`, body), params({ id }))

beforeEach(() => {
  resetStudyRoute()
  setMock.mockResolvedValue({ id: ID })
})

describe.each([
  ["dismissed", "study.gap_dismissed"],
  ["open", "study.gap_reopened"],
  // What Undo sends for one that was "Post started".
  ["drafted", "study.gap_reopened"],
])("PATCH /gaps/[id] to %s", (status, action) => {
  expectGuards(() => send({ status }), [setMock])

  it("changes it for the resolved business, and writes one audit row, with only the id", async () => {
    expect((await send({ status })).status).toBe(204)
    expect(setMock.mock.calls).toEqual([[BIZ, ID, status]])
    expect(recordAuditMock).toHaveBeenCalledTimes(1)
    expect(auditFor(action)).toMatchObject({ category: "admin_write", outcome: "success", metadata: {} })
    expect(auditFor(action).target).toEqual({ type: "study_gap", id: ID })
  })

  // What the data layer answers for another business's gap, for a question that is no gap, and for a status it cannot have.
  it("404s one that the data layer does not find, and audits that it failed", async () => {
    setMock.mockResolvedValue(null)
    expect((await send({ status })).status).toBe(404)
    expect(auditFor(action)).toMatchObject({ outcome: "failure" })
  })

  it("404s a malformed id", async () => {
    expect((await send({ status }, "nope")).status).toBe(404)
    expect(setMock).not.toHaveBeenCalled()
  })

  it("audits somebody who may not", async () => {
    authMock.mockResolvedValue(STAFF_NO_STUDY)
    await send({ status })
    expect(auditFor(action)).toMatchObject({ outcome: "denied" })
  })
})

it.each([[null], [{}], [{ status: "covered" }], [{ status: null }]])("400s %j", async (body) => {
  expect((await send(body)).status).toBe(400)
  expect(setMock).not.toHaveBeenCalled()
})

it("400s a request with no body", async () => {
  expect((await PATCH(req("PATCH", `/gaps/${ID}`), params({ id: ID }))).status).toBe(400)
  expect(setMock).not.toHaveBeenCalled()
})
