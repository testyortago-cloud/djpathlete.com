// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { googleTagSnippet } from "@/components/shared/GoogleAnalytics"

// The snippet the root layout runs once per full page load. It must never load
// Google's tag, or let an already loaded one send, while an admin address is in
// play: the page itself, the page we came from, or the sign-in page's return address.
const IDS = ["G-TEST1", "AW-123"]

type Win = Window & Record<string, unknown>
const win = window as unknown as Win

function boot(path: string, referrer = "") {
  window.history.replaceState(null, "", path)
  Object.defineProperty(document, "referrer", { configurable: true, get: () => referrer })
  new Function(googleTagSnippet(IDS))()
}

const tagScripts = () => [...document.querySelectorAll("script")].filter((s) => s.src.includes("googletagmanager.com/gtag/js"))
const loaded = () => tagScripts().length === 1 && typeof win.gtag === "function"
const notLoaded = () => tagScripts().length === 0 && win.gtag === undefined && win.dataLayer === undefined

afterEach(() => {
  for (const s of tagScripts()) s.remove()
  delete win.gtag
  delete win.dataLayer
  for (const id of IDS) delete win[`ga-disable-${id}`]
})

describe("googleTagSnippet", () => {
  it("loads the tag on a public page and configures both ids", () => {
    boot("/about")
    expect(loaded()).toBe(true)
    expect(tagScripts()[0].src).toBe("https://www.googletagmanager.com/gtag/js?id=G-TEST1")
    const configs = (win.dataLayer as IArguments[]).map((a) => [...a]).filter((a) => a[0] === "config")
    expect(configs).toEqual([["config", "G-TEST1"], ["config", "AW-123"]])
    for (const id of IDS) expect(win[`ga-disable-${id}`]).toBe(false)
  })

  it("stops sending once the admin is opened in the window, and stays stopped after leaving it", () => {
    boot("/contact")
    window.history.pushState(null, "", "/admin/study?q=private")
    for (const id of IDS) expect(win[`ga-disable-${id}`]).toBe(true)
    window.history.pushState(null, "", "/about")
    for (const id of IDS) expect(win[`ga-disable-${id}`]).toBe(true)
  })

  it("drops a conversion fired after the admin was opened, and passes one fired before", () => {
    boot("/contact")
    const fire = () => (win.gtag as (...a: unknown[]) => void)("event", "conversion", { send_to: "AW-123/x" })
    const conversions = () => (win.dataLayer as IArguments[]).filter((a) => a[1] === "conversion").length
    fire()
    expect(conversions()).toBe(1)
    window.history.pushState(null, "", "/admin/study")
    window.history.pushState(null, "", "/shop/orders/1/thank-you")
    fire()
    expect(conversions()).toBe(1)
  })

  it.each([
    ["an admin page", "/admin/study/topics?area=knee", ""],
    ["the admin's own root", "/admin", ""],
    ["the sign-in page on its way back to the admin", "/login?expired=1&callbackUrl=%2Fadmin%2Fstudy%3Fx%3D1", ""],
    ["a public page opened from the admin", "/contact", "http://localhost:3000/admin/clients?q=private"],
  ])("does not load on %s", (_name, path, referrer) => {
    boot(path, referrer)
    expect(notLoaded()).toBe(true)
  })

  it.each([
    ["a client page", "/client/programs/success", ""],
    ["the sign-in page on its way back to a client page", "/login?callbackUrl=%2Fclient%2Ftraining", ""],
    ["a public page whose name only starts with admin", "/administration", ""],
    ["a public page opened from another site's admin", "/about", "https://example.com/admin/x"],
  ])("still loads on %s", (_name, path, referrer) => {
    boot(path, referrer)
    expect(loaded()).toBe(true)
  })
})
