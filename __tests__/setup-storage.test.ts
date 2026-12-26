// @vitest-environment jsdom
// Node 25 and later have a sessionStorage and a localStorage of their own, and vitest's jsdom environment leaves those in
// place. A test that makes `Storage.prototype` throw would then never reach the code it is about. See setup.tsx.
import { afterEach, describe, expect, it, vi } from "vitest"

afterEach(() => vi.restoreAllMocks())

describe.each(["sessionStorage", "localStorage"] as const)("%s in a test", (name) => {
  it("is of the page's own Storage, so a browser that keeps nothing can be played", () => {
    expect(Object.getPrototypeOf(globalThis[name])).toBe(Storage.prototype)
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("no", "QuotaExceededError")
    })
    expect(() => globalThis[name].setItem("a", "1")).toThrow("no")
  })

  it("keeps what it is given, and is the one on window", () => {
    globalThis[name].setItem("a", "1")
    expect(window[name].getItem("a")).toBe("1")
    globalThis[name].clear()
    expect(window[name]).toHaveLength(0)
  })
})
