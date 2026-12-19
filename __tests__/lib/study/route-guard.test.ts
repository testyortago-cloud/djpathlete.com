// @vitest-environment node
// What a refusal says: these sentences come up as they are, on the page he is on.
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  authMock,
  NoAccessibleBusinessError,
  req,
  resetStudyRoute,
  resolveTenantMock,
  STAFF_NO_STUDY,
} from "@/__tests__/helpers/study-route"

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())

import { notFound, studyGate } from "@/lib/study/route-guard"

const NO_ACCESS = "You don't have access to Study. Ask the owner for it."

beforeEach(resetStudyRoute)

describe("what a refusal says", () => {
  it.each([
    [
      "signed out",
      () => authMock.mockResolvedValue(null),
      "You are signed out. Sign in again in another tab, then try again here.",
    ],
    ["no permission", () => authMock.mockResolvedValue(STAFF_NO_STUDY), NO_ACCESS],
    ["no business", () => resolveTenantMock.mockRejectedValue(new NoAccessibleBusinessError()), NO_ACCESS],
  ])("%s", async (_, given, sentence) => {
    given()
    const res = (await studyGate(req("POST", "/courses"))) as Response
    expect(await res.json()).toEqual({ error: sentence })
  })

  it("gone", async () => {
    expect(await notFound().json()).toEqual({ error: "This is not here any more. Refresh the page." })
  })
})
