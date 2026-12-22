// Records what the Google tags would send, page by page, from the dev server.
// Nothing leaves the machine: the tag scripts are answered from local copies
// (argv[3], argv[4]) and every other request to a Google host is answered 204.
// Usage: node measure.mjs <repo dir> <gtag.js for G-…> <gtag.js for AW-…>
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
const require = createRequire(process.argv[2] + "/package.json")
const { chromium } = require("playwright")
const ga = readFileSync(process.argv[3], "utf8"), aw = readFileSync(process.argv[4], "utf8")
const BASE = "http://localhost:3050"
const GOOGLE = /(^|\.)(google|googletagmanager|google-analytics|doubleclick|googleadservices|googlesyndication|gstatic)\.[a-z.]+$/
const browser = await chromium.launch()
async function ctx(signIn) {
  const c = await browser.newContext({ serviceWorkers: "block" })
  const hits = []
  await c.route((u) => GOOGLE.test(u.hostname), async (route) => {
    const r = route.request(), u = new URL(r.url())
    if (u.pathname === "/gtag/js") {
      hits.push(`SCRIPT ${u.searchParams.get("id")}`)
      return route.fulfill({ contentType: "application/javascript", body: (u.searchParams.get("id") ?? "").startsWith("AW") ? aw : ga })
    }
    const all = decodeURIComponent(r.url() + " " + (r.postData() ?? ""))
    hits.push(`${u.hostname}${u.pathname} en=${u.searchParams.get("en") ?? ""} dl=${u.searchParams.get("dl") ?? u.searchParams.get("url") ?? ""} dr=${u.searchParams.get("dr") ?? u.searchParams.get("ref") ?? ""}${/\/admin|SECRETWORD/.test(all) ? "   <<< ADMIN ADDRESS" : ""}${r.headers().referer?.includes("/admin") ? "   <<< ADMIN REFERER" : ""}`)
    return route.fulfill({ status: 204, body: "" })
  })
  const p = await c.newPage()
  if (signIn) { await p.goto(`${BASE}/api/dev/login?callbackUrl=/admin/dashboard`, { timeout: 180000 }); await p.waitForTimeout(6000); hits.length = 0 }
  return { c, p, hits }
}
const say = (name, hits) => { console.log(`\n## ${name}: ${hits.length} requests, ${hits.filter((h) => h.includes("<<<")).length} with an admin address`); for (const h of hits) console.log("  ", h); hits.length = 0 }
const push = (p, to) => p.evaluate((t) => window.next.router.push(t), to)
{
  const { c, p, hits } = await ctx(true)
  await p.goto(`${BASE}/admin/study/topics?area=SECRETWORD`, { timeout: 180000 }); await p.waitForTimeout(7000)
  say("1 admin page, full load", hits)
  await push(p, "/admin/clients?q=SECRETWORD"); await p.waitForTimeout(7000)
  say("2 admin to admin, in-app", hits)
  await push(p, "/about"); await p.waitForTimeout(9000)
  say("3 admin to public, in-app", hits)
  await push(p, "/admin/study?x=SECRETWORD"); await p.waitForTimeout(9000)
  say("4 public to admin, in-app", hits)
  await p.mouse.wheel(0, 5000); await p.waitForTimeout(3000)
  await p.evaluate(() => { location.href = "/contact" }); await p.waitForTimeout(9000)
  say("5 admin to public, full load", hits)
  await p.goBack(); await p.waitForTimeout(8000)
  say("6 back button to admin", hits)
  await c.close()
}
{
  const { c, p, hits } = await ctx(false)
  await p.goto(`${BASE}/`, { timeout: 180000 }); await p.waitForTimeout(7000)
  say("7 public home, full load", hits)
  await push(p, "/about"); await p.waitForTimeout(8000)
  say("8 public to public, in-app", hits)
  await p.goto(`${BASE}/login?expired=1&callbackUrl=${encodeURIComponent("/admin/study?x=SECRETWORD")}`, { timeout: 180000 }); await p.waitForTimeout(8000)
  say("9 sign-in page after an expired admin session", hits)
  await p.goto(`${BASE}/admin/study?x=SECRETWORD`, { timeout: 180000 }); await p.waitForTimeout(8000)
  console.log("landed on", p.url())
  say("10 admin address while signed out", hits)
  await c.close()
}
{
  // A tag already loaded on a public page, then the admin, then back to a
  // public page in the same window: every way left to send must stay shut.
  const { c, p, hits } = await ctx(true)
  await p.goto(`${BASE}/contact`, { timeout: 180000 }); await p.waitForTimeout(7000)
  // Control: the same two calls before the admin, to show they are seen when they send.
  await p.evaluate(() => {
    window.gtag("event", "conversion", { send_to: "AW-18133890533/TEST" })
    window.gtag("event", "test_event", { note: "public" })
  })
  await p.waitForTimeout(6000)
  say("11 public page, full load, signed in, a conversion and an event fired", hits)
  await push(p, "/admin/study?x=SECRETWORD"); await p.mouse.wheel(0, 5000); await p.waitForTimeout(8000)
  say("12 public to admin, in-app (tag already loaded)", hits)
  await push(p, "/about"); await p.waitForTimeout(8000)
  await p.evaluate(() => {
    window.gtag("event", "conversion", { send_to: "AW-18133890533/TEST" })
    window.gtag("event", "test_event", { note: "after the admin" })
  })
  await p.waitForTimeout(6000)
  await p.goto("about:blank"); await p.waitForTimeout(3000)
  say("13 back to public, a conversion and an event fired, then the page closed", hits)
  await c.close()
}
await browser.close()
