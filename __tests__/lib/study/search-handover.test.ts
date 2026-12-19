// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest"
import { keepSearch, keptSearch, SEARCH_PAGE } from "@/lib/study/search-handover"

beforeEach(() => sessionStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe("his words, on their way to the search page", () => {
  it("are kept in this tab with the result he opened, and stay there for a reload", () => {
    expect(keptSearch()).toBeNull()
    keepSearch({ words: "winging", opened: "p1" })
    for (const _time of ["first", "reload"]) expect(keptSearch()).toEqual({ words: "winging", opened: "p1" })
    expect(localStorage).toHaveLength(0)
  })

  it("take the place of the ones before, with what was opened of those", () => {
    keepSearch({ words: "winging", opened: "p1" })
    keepSearch({ words: "neck" })
    expect(keptSearch()).toEqual({ words: "neck" })
    expect(sessionStorage).toHaveLength(1)
  })

  it("are not there when there is no room for them, and then the ones before are gone too", () => {
    keepSearch({ words: "neck", opened: "p1" })
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("no", "QuotaExceededError")
    })
    keepSearch({ words: "winging" })
    expect(keptSearch()).toBeNull()
  })

  it("are not there when the browser does not keep them, and nothing breaks", () => {
    const refuse = () => {
      throw new DOMException("no", "SecurityError")
    }
    for (const way of ["setItem", "getItem", "removeItem"] as const) {
      vi.spyOn(Storage.prototype, way).mockImplementation(refuse)
    }
    keepSearch({ words: "winging" })
    expect(keptSearch()).toBeNull()
  })

  it.each(["{", "null", "7", `{"words":7}`])("are not there when what is kept is damaged: %s", (damaged) => {
    keepSearch({ words: "winging" })
    sessionStorage.setItem(sessionStorage.key(0)!, damaged)
    expect(keptSearch()).toBeNull()
  })

  it("are not in the address", () => expect(SEARCH_PAGE).toBe("/admin/study/search"))
})
