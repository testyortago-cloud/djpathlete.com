// @vitest-environment jsdom
// Only the session, the business and the network are faked: the permission check is the real one. What the panel in it
// does is tested in SearchPanel.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen } from "@testing-library/react"
import { ADMIN, BIZ, CLIENT, STAFF_NO_STUDY, STAFF_STUDY } from "@/__tests__/helpers/study-route"

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`)
  },
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenant: vi.fn() }))

import { auth } from "@/lib/auth"
import { canAccessPath } from "@/lib/permissions/registry"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { keepSearch } from "@/lib/study/search-handover"
import SearchPage, { metadata } from "@/app/(admin)/admin/study/search/page"

const answer = (mock: unknown, value: unknown) => vi.mocked(mock as () => Promise<unknown>).mockResolvedValue(value)
const inBusiness = (businessId: string) => answer(resolveAdminTenant, { businessId, choices: [], isOperator: false })
const fetchMock = vi.fn(() => new Promise(() => {}))

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  answer(auth, ADMIN)
  inBusiness(BIZ)
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe("the search page", () => {
  it.each([
    ["nobody signed in", null, "redirect /login"],
    ["a client", CLIENT, "redirect /client/dashboard"],
    ["staff without the study permission", STAFF_NO_STUDY, "redirect /admin/no-access?from=study"],
  ])("sends %s away", async (_who, session, where) => {
    answer(auth, session)
    await expect(SearchPage()).rejects.toThrow(where)
    expect(resolveAdminTenant).not.toHaveBeenCalled()
  })

  it("lets staff with the study permission in, through the door in front of it too", async () => {
    answer(auth, STAFF_STUDY)
    render(await SearchPage())
    expect(screen.getByRole("heading", { level: 1, name: "Search" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Study" }).getAttribute("href")).toBe("/admin/study")
    for (const path of ["/admin/study/search", "/api/admin/study/search"]) {
      expect(canAccessPath(STAFF_STUDY.user as never, path)).toBe(true)
      expect(canAccessPath(STAFF_NO_STUDY.user as never, path)).toBe(false)
    }
  })

  it("has a title without his words", () => {
    expect(metadata).toEqual({ title: "Search | Study | Admin | DJP Athlete" })
  })

  it("searches again after a switch of business, and keeps nothing of the first one", async () => {
    keepSearch({ words: "winging" })
    const { rerender } = render(await SearchPage())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    rerender(await SearchPage())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    inBusiness("another one")
    rerender(await SearchPage())
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
