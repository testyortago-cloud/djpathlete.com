// Real-app capture of Settings > Output Sports > "Clients with the same name in Output":
// the list, then "Link all", then the emptied list.
//
// WRITES TO THE DEV CLONE ONLY (anjvztjiokcgiyhobknq): the links "Link all" creates. They are
// deleted at the end; links that existed before the run are left alone. Nothing is synced, so no
// results are imported. Needs the clone already connected to Output (Settings > Output Sports).
//
// Run (dev server on 3050): node scripts/capture-output-link-matches.mjs
import { cpSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { chromium } from "playwright"
import { createClient } from "@supabase/supabase-js"
import dotenv from "dotenv"
import { annotate } from "./_annotate-lib.mjs"

const env = dotenv.config({ path: ".env.local", quiet: true }).parsed
if (new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname !== "anjvztjiokcgiyhobknq.supabase.co")
  throw Error("Development clone only: .env.local must point at anjvztjiokcgiyhobknq")
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

const APP = process.env.APP_URL ?? "http://localhost:3050"
// Shots are written OUTSIDE the project while the browser runs (a new file inside it makes the
// dev server rebuild and reload the page mid-capture), then copied in at the end.
const DEST = "screenshots/output-link-matches"
const OUT = process.env.CAPTURE_TMP ?? `${tmpdir()}/capture-output-link-matches`
const W = 1440
const H = 900
mkdirSync(`${OUT}/raw`, { recursive: true })

const check = (name, ok, evidence = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${evidence ? ` -- ${evidence}` : ""}`)
  if (!ok) throw Error(`ASSERTION FAILED: ${name}`)
}
const marker = async (loc, caption, place = "before") => {
  const b = await loc.first().boundingBox()
  if (!b) throw Error(`no box for marker: ${caption}`)
  const x = place === "after" ? b.x + b.width + 22 : place === "above" ? b.x + b.width / 2 : b.x - 22
  const y = place === "above" ? b.y - 22 : b.y + b.height / 2
  return { x: Math.round(x), y: Math.round(y), caption }
}

const { data: conns } = await db.from("output_connections").select("business_id, last_error")
if (conns?.length !== 1 || conns[0].last_error) throw Error("the clone needs exactly one working Output connection")
const linkKey = (l) => `${l.business_id}:${l.client_user_id}`
const { data: before } = await db.from("output_athlete_links").select("business_id, client_user_id, output_athlete_id")
const keep = new Set((before ?? []).map(linkKey))

// The clone's clients predate the coach's Output athletes, so no name matches on its own. Seed
// temporary clients named after a few unlinked Output athletes (read here, never printed), plus a
// second client sharing one more athlete's name, which the card must leave out as ambiguous.
if (!env.OUTPUT_OWNER_EMAIL || !env.OUTPUT_OWNER_PASSWORD) throw Error("OUTPUT_OWNER_EMAIL / _PASSWORD missing")
const OUT_API = "https://api.outputsports.com/api/v1"
const tokenRes = await fetch(`${OUT_API}/oauth/token`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ grantType: "password", email: env.OUTPUT_OWNER_EMAIL, password: env.OUTPUT_OWNER_PASSWORD }),
})
if (!tokenRes.ok) throw Error(`Output login answered ${tokenRes.status}`)
const { accessToken } = await tokenRes.json()
const athletes = await (
  await fetch(`${OUT_API}/athletes`, { headers: { authorization: `Bearer ${accessToken}` } })
).json()
const linkedIds = new Set((before ?? []).map((l) => l.output_athlete_id))
const split = (a) => {
  const full = (a.fullName?.trim() || `${a.firstName ?? ""} ${a.lastName ?? ""}`.trim()).replace(/\s+/g, " ")
  const [first, ...rest] = full.split(" ")
  return { first, last: rest.join(" ") }
}
const free = athletes.filter((a) => !linkedIds.has(a.id) && split(a).last)
if (free.length < 5) throw Error("need 5 unlinked Output athletes with a first and last name")
const seedPeople = [...free.slice(0, 4).map(split), split(free[4]), split(free[4])]
const seedEmails = seedPeople.map(
  (p, i) => `${p.first}.${p.last}${i === 5 ? ".2" : ""}`.toLowerCase().replace(/[^a-z0-9.]/g, "") + "@example.com",
)
const { data: clash } = await db.from("users").select("id").in("email", seedEmails)
if (clash?.length) throw Error("a seed email already exists on the clone; not touching it")
const { data: seeded, error: seedError } = await db
  .from("users")
  .insert(
    seedPeople.map((p, i) => ({
      email: seedEmails[i],
      first_name: p.first,
      last_name: p.last,
      role: "client",
      status: "active",
      email_verified: true,
    })),
  )
  .select("id")
if (seedError) throw seedError
console.log(`seeded ${seeded.length} temporary clients (4 single matches, 1 shared name)`)

async function cleanup() {
  const { data: now } = await db.from("output_athlete_links").select("business_id, client_user_id")
  const created = (now ?? []).filter((l) => !keep.has(linkKey(l)))
  for (const l of created) {
    await db
      .from("output_athlete_links")
      .delete()
      .eq("business_id", l.business_id)
      .eq("client_user_id", l.client_user_id)
  }
  const { count } = await db.from("users").delete({ count: "exact" }).in("email", seedEmails)
  console.log(
    `cleanup: removed ${created.length} link(s) and ${count} seeded client(s); kept ${keep.size} earlier link(s)`,
  )
}

let browser
try {
  browser = await chromium
    .launch({ channel: "chrome", headless: true })
    .catch(() => chromium.launch({ headless: true }))
  const page = await (
    await browser.newContext({ viewport: { width: W, height: H }, reducedMotion: "reduce" })
  ).newPage()
  const pageErrors = []
  page.on("pageerror", (e) => pageErrors.push(e.message))
  const shot = async (file, opts) => {
    await page.mouse.move(3, 3)
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${OUT}/raw/${file}`, fullPage: true })
    await annotate(`${OUT}/raw/${file}`, `${OUT}/${file}`, opts)
  }
  const path = "/admin/settings/output-sports"

  // 1. The list of exact matches.
  await page.goto(`${APP}/api/dev/login?callbackUrl=${encodeURIComponent(path)}`, {
    waitUntil: "load",
    timeout: 180000,
  })
  const heading = page.getByRole("heading", { name: "Clients with the same name in Output" })
  await heading.waitFor({ timeout: 120000 })
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" })
  const linkAll = page.getByRole("button", { name: /^Link all \d+$/ })
  await linkAll.waitFor({ timeout: 60000 })
  await page.waitForTimeout(1500) // hydration
  const n = Number((await linkAll.textContent()).match(/\d+/)[0])
  const rows = page.locator("[data-slot=data-table-row]")
  check("the button counts the rows it will link", (await rows.count()) === n, `${n} rows`)
  check("the four single-name seeds are listed, the shared name is not", n === 4, `${n} rows`)
  const shared = page.getByText(/^1 name is shared by more than one person/)
  check("the shared name is called out under the list", await shared.isVisible())
  const linkedLine = page.getByText(/clients? linked$/)
  const linkedBefore = Number((await linkedLine.textContent()).match(/· (\d+)/)[1])
  await shot("01-exact-matches.png", {
    title: "Link every same-name client at once",
    subtitle: "Settings > Output Sports",
    markers: [
      await marker(heading, "Output athletes with exactly the same name as one client here."),
      await marker(rows.first().locator("td").first(), "Name in Output."),
      await marker(rows.first().locator("td").nth(1), "The client it will be linked to.", "after"),
      await marker(linkAll, `One click links all ${n}.`, "above"),
      await marker(page.getByText("Their results come in by themselves"), "Results arrive with the hourly sync."),
      await marker(shared, "Two clients share this name, so it is left for a manual pick."),
    ],
  })

  // 2. Link all, then the emptied list.
  await linkAll.click()
  const done = page.getByText("No clients left to link by name.")
  await done.waitFor({ timeout: 120000 })
  // The toast lasts about 4 s, so the shot comes first and the database checks after it.
  const toast = page.getByText(/^Linked \d+ clients?\./)
  await toast.waitFor({ timeout: 10000 })
  await page.waitForFunction((want) => document.body.innerText.includes(`· ${want} clients linked`), linkedBefore + n, {
    timeout: 30000,
  })
  await shot("02-after-link-all.png", {
    title: "Linked",
    subtitle: "Settings > Output Sports",
    markers: [
      await marker(toast, "How many were linked, and when their results arrive.", "above"),
      await marker(linkedLine, `The linked count went from ${linkedBefore} to ${linkedBefore + n}.`, "after"),
      await marker(done, "Nothing left to link by name."),
    ],
  })
  check("the page's linked count went up by the same number", true, `${linkedBefore} -> ${linkedBefore + n}`)
  const { data: after } = await db.from("output_athlete_links").select("business_id, client_user_id")
  const made = (after ?? []).filter((l) => !keep.has(linkKey(l))).length
  check("Link all created exactly one link per row", made === n, `${made} new links`)
  const { count: imported } = await db
    .from("performance_tests")
    .select("id", { count: "exact", head: true })
    .not("output_key", "is", null)
    .gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString())
  check("linking pulled no results in the click itself", imported === 0, `${imported} rows written in the last 10 min`)
  check("no page errors", pageErrors.length === 0, pageErrors.join(" | "))
} finally {
  await browser?.close()
  await cleanup()
}

mkdirSync(DEST, { recursive: true })
cpSync(OUT, DEST, { recursive: true })
console.log(`shots copied to ${DEST}`)
