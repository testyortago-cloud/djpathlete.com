// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, auditFor, BIZ, ID, USER_ID } from "@/__tests__/helpers/study-route"

const topicMock = vi.fn()
const checkMock = vi.fn()
vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-topics", () => ({ getStudyTopic: (...a: unknown[]) => topicMock(...a) }))
vi.mock("@/lib/db/study-outputs", () => ({ setStudyTopicCheck: (...a: unknown[]) => checkMock(...a) }))

import { DELETE, PUT } from "@/app/api/admin/study/topics/[id]/checked/route"

const MADE = "2026-12-18T10:00:00.123+00:00"
const send = (method: "PUT" | "DELETE", body: unknown = { generated_at: MADE }, id = ID) =>
  (method === "PUT" ? PUT : DELETE)(req(method, `/topics/${id}/checked`, body) as never, params({ id }))

beforeEach(() => {
  resetStudyRoute()
  topicMock.mockResolvedValue({ id: ID, status: "kept" })
  checkMock.mockResolvedValue(true)
})

describe.each([
  ["PUT", USER_ID, "study.topic_page_checked"],
  ["DELETE", null, "study.topic_page_unchecked"],
] as const)("%s /topics/[id]/checked", (method, who, action) => {
  expectGuards(() => send(method), [topicMock, checkMock])

  it("changes the mark of the text it names, and audits", async () => {
    expect((await send(method)).status).toBe(204)
    expect(topicMock).toHaveBeenCalledWith(BIZ, ID)
    expect(checkMock.mock.calls).toEqual([[BIZ, ID, MADE, who]])
    expect(auditFor(action)).toMatchObject({ outcome: "success", target: { type: "study_topic", id: ID } })
  })

  it("409s in plain words when the page was made again since, or is being made again", async () => {
    checkMock.mockResolvedValue(false)
    const res = await send(method)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: "This page is being made again, or has been since you opened it. Read the new one first.",
    })
  })

  it("404s a topic that is unknown, another business's, or removed", async () => {
    expect((await send(method, undefined, "nope")).status).toBe(404)
    for (const topic of [null, { id: ID, status: "dismissed" }]) {
      topicMock.mockResolvedValue(topic)
      expect((await send(method)).status).toBe(404)
    }
    expect(checkMock).not.toHaveBeenCalled()
  })

  it.each([[null], [{}], [{ generated_at: "yesterday" }]])("400s %j", async (body) => {
    expect((await send(method, body)).status).toBe(400)
    expect(checkMock).not.toHaveBeenCalled()
  })
})
