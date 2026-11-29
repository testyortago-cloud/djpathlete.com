// Photographs Performance Assessments and the program assign picker, scoped to a
// teammate's ASSIGNED clients (owner ruling 2026-11-29), on the REAL app:
//   Marcus (Coach preset: clients, programs, schedule, form reviews; 5 assigned clients)
//   Darren (the owner), for contrast: sees every client, unchanged.
//
//   AUTH_TRUST_HOST=true npx next dev --port 3062
//   APP=http://localhost:3062 node scripts/capture-assigned-client-scope.mjs
//
// DEV CLONE ONLY. The dev clone has no assessment template, so the script creates
// one as the owner through the real POST route and deletes it again at the end
// (templates send nothing to anyone). Everything else is read-only.

import { mkdirSync, readFileSync, rmSync } from "node:fs"
import { chromium } from "playwright"
import { encode } from "next-auth/jwt"
import { createClient } from "@supabase/supabase-js"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/assigned-client-scope"
const DSF = 2
const PRIMARY = "00000000-0000-0000-0000-000000000001"
// "Back Build": one of Marcus's clients and one other client are on it.
const PROGRAM = "55598e06-fc52-4ff8-968e-b61cd909c9b2"

const env = {}
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host.split(".")[0]
if (ref !== DEV_REF) throw new Error(`DEV CLONE ONLY; refusing — env points at ${ref}`)
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

async function user(email, role) {
  const { data } = await supabase
    .from("users")
    .select("id, email, first_name, last_name, role")
    .eq("email", email)
    .single()
  if (data?.role !== role) throw new Error(`${email} is not ${role}`)
  return data
}
const marcus = await user("marcus.bell@djpathlete.demo", "staff")
const owner = await user("admin@darrenjpaul.com", "admin")

const { data: links } = await supabase.from("team_member_clients").select("client_id").eq("staff_user_id", marcus.id)
const assigned = new Set((links ?? []).map((l) => l.client_id))
const { data: rows } = await supabase
  .from("performance_assessments")
  .select("id, client_user_id")
  .eq("is_template", false)
const othersAssessment = (rows ?? []).find((r) => !assigned.has(r.client_user_id))?.id
if (!othersAssessment) throw new Error("no assessment for a client outside Marcus's list")
console.log(
  `Marcus: ${assigned.size} assigned clients; assessments ${rows.length}, his ${rows.filter((r) => assigned.has(r.client_user_id)).length}`,
)

const browser = await chromium.launch()

async function contextFor(u) {
  const token = await encode({
    secret: env.NEXTAUTH_SECRET,
    salt: "authjs.session-token",
    token: { id: u.id, sub: u.id, email: u.email, name: `${u.first_name} ${u.last_name}`, role: u.role },
    maxAge: 24 * 60 * 60,
  })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DSF })
  await ctx.addCookies([
    { name: "authjs.session-token", value: token, url: APP, httpOnly: true, sameSite: "Lax" },
    { name: "djp_business", value: PRIMARY, url: APP, sameSite: "Lax" },
  ])
  return ctx
}

async function markerOn(page, locator, caption, { place = "left", xRef = null } = {}) {
  const n = await locator.count()
  if (n === 0) {
    console.warn(`  !! MARKER TARGET NOT FOUND — caption mispositioned: "${caption}"`)
    return { x: 120, y: 120, caption }
  }
  if (n > 1) console.warn(`  !! MARKER TARGET MATCHED ${n} ELEMENTS, using the first: "${caption}"`)
  const box = await locator.first().boundingBox()
  const ref = xRef ? await xRef.boundingBox() : null
  if (ref) {
    const x = place === "right" ? ref.x + ref.width + 26 : ref.x - 26
    return { x: Math.round(x * DSF), y: Math.round((box.y + box.height / 2) * DSF), caption }
  }
  const x = place === "right" ? box.x + box.width + 22 : place === "below" ? box.x + box.width / 2 : box.x - 22
  const y = place === "below" ? box.y + box.height + 18 : box.y + box.height / 2
  return { x: Math.round(x * DSF), y: Math.round(y * DSF), caption }
}

async function open(page, path) {
  await page.goto(`${APP}${path}`, { waitUntil: "domcontentloaded", timeout: 180_000 })
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {})
  await page.waitForTimeout(2000)
  const at = new URL(page.url()).pathname
  if (at !== path) throw new Error(`expected ${path}, landed on ${at}`)
  await page.addStyleTag({
    content: "nextjs-portal { display: none !important; } html { scroll-behavior: auto !important; }",
  })
}

// A button clicked before hydration does nothing: retry until the dialog is up.
async function openDialog(page, button) {
  for (let i = 0; i < 10; i++) {
    await button.click()
    if (
      await page
        .getByRole("dialog")
        .isVisible()
        .catch(() => false)
    )
      return page.getByRole("dialog")
    await page.waitForTimeout(1000)
  }
  throw new Error("dialog never opened")
}

async function shoot(page, name, opts) {
  await page.mouse.move(4, 4)
  await page.waitForTimeout(400)
  const raw = `${OUT}/.raw-${name}`
  await page.screenshot({ path: raw })
  const r = await annotate(raw, `${OUT}/${name}`, opts)
  rmSync(raw)
  console.log(`  ${name}  ${r.width}x${r.height}`)
}

const emailsIn = (dialog) => dialog.getByText(/@/)

mkdirSync(OUT, { recursive: true })
const o = await contextFor(owner)
const op = await o.newPage()
let templateId = null
try {
  // ── Set-up, as the owner, through the real route ─────────────────────────
  await open(op, "/admin/performance-assessments")
  const created = await op.request.post(`${APP}/api/admin/performance-assessments`, {
    data: {
      title: "Speed & Power Screen",
      is_template: true,
      exercises: [
        { exercise_id: null, custom_name: "Broad jump", result_unit: "cm" },
        { exercise_id: null, custom_name: "10 m sprint", result_unit: "s" },
        { exercise_id: null, custom_name: "Countermovement jump", result_unit: "cm" },
      ],
    },
  })
  if (created.status() !== 201) throw new Error(`template create answered ${created.status()}`)
  templateId = (await created.json()).id
  console.log(`  template ${templateId} created`)

  // ── Marcus ──────────────────────────────────────────────────────────────
  const m = await contextFor(marcus)
  const page = await m.newPage()

  await open(page, "/admin/performance-assessments")
  await shoot(page, "01-coach-assessments-list.png", {
    title: "A coach sees only his own clients' assessments",
    subtitle:
      `Real /admin/performance-assessments signed in as Marcus (Coach). The dev data holds ${rows.length} client ` +
      "assessments; he sees the one that belongs to a client assigned to him. The template is shared with everyone.",
    markers: [
      await markerOn(page, page.getByText("Speed & Power Screen"), "Templates have no client: shared with the team.", {
        place: "right",
      }),
      await markerOn(page, page.getByText("Jump performance"), "His client's assessment, and nobody else's.", {
        place: "right",
      }),
    ],
  })

  let dialog = await openDialog(page, page.getByRole("button", { name: "Assign to athletes" }))
  const coachAthletes = await emailsIn(dialog).count()
  console.log(`  Marcus's template picker: ${coachAthletes} athletes`)
  if (coachAthletes !== assigned.size) throw new Error(`expected ${assigned.size} athletes, saw ${coachAthletes}`)
  await shoot(page, "02-coach-assessment-picker.png", {
    title: "Assigning a template: only his 5 clients",
    subtitle:
      "The same page, Assign to athletes. Before this change the list held every client in the business, with " +
      "their email. Naming any other client in the request is now refused (403).",
    markers: [
      await markerOn(page, dialog.getByText(/@/).first(), `${coachAthletes} athletes: the clients assigned to him.`, {
        xRef: dialog,
      }),
    ],
  })
  await page.keyboard.press("Escape")

  await open(page, `/admin/programs/${PROGRAM}`)
  dialog = await openDialog(page, page.getByRole("button", { name: "Assign", exact: true }))
  const coachClients = await emailsIn(dialog).count()
  console.log(`  Marcus's program picker: ${coachClients} clients`)
  if (coachClients !== assigned.size) throw new Error(`expected ${assigned.size} clients, saw ${coachClients}`)
  await shoot(page, "03-coach-program-assign.png", {
    title: "Assigning a program: only his 5 clients",
    subtitle:
      "Real program builder for “Back Build”, signed in as Marcus. Two clients are on this program; he sees the one " +
      "assigned to him. Assign and Give to client refuse any other client (403).",
    markers: [
      await markerOn(page, dialog.getByText("Assigned", { exact: true }), "His client already on the program.", {
        place: "right",
        xRef: dialog,
      }),
      await markerOn(page, dialog.getByText(/@/).first(), `${coachClients} clients in the list, all his.`, {
        xRef: dialog,
      }),
    ],
  })
  await page.keyboard.press("Escape")

  // "Copy from" lists every program with its clients: only his may be named.
  const { sources } = await (await page.request.get(`${APP}/api/admin/programs/copy-sources?exclude=${PROGRAM}`)).json()
  const named = sources.flatMap((s) => s.assignees.map((a) => a.id))
  console.log(
    `  Marcus's Copy from: ${sources.length} programs, ${named.length} client names, all his: ${named.every((id) => assigned.has(id))}`,
  )
  if (!named.every((id) => assigned.has(id))) throw new Error("Copy from names a client outside Marcus's list")

  // The week panel loads its own list of who is on the program.
  const panel = page.getByRole("button", { name: /Client week access/ })
  await panel.scrollIntoViewIfNeeded()
  await panel.click()
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {})
  await page.waitForTimeout(1000)
  await panel.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }))
  await page.evaluate(() => window.scrollBy({ top: -90, behavior: "instant" }))
  const unknownRows = await page.getByText("Unknown Client").count()
  const badge = (await panel.textContent()) ?? ""
  console.log(`  Marcus's week panel: "${badge.trim()}", Unknown Client rows: ${unknownRows}`)
  if (unknownRows !== 0 || !/1 client\b/.test(badge))
    throw new Error("the week panel shows a client outside Marcus's list")
  await shoot(page, "07-coach-week-panel.png", {
    title: "The week panel lists only his client",
    subtitle:
      "Same program, “Client week access” opened. Two clients are on “Back Build”; Marcus can see and change weeks " +
      "only for his own. Before, the other client appeared as “Unknown Client” with working controls.",
    markers: [
      await markerOn(page, panel.getByText(/client$/), "1 client: his. The other is not listed.", { place: "right" }),
    ],
  })

  await page.goto(`${APP}/admin/performance-assessments/${othersAssessment}`, { waitUntil: "domcontentloaded" })
  await page.waitForTimeout(2000)
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" })
  const nf = page.getByText(/doesn.t exist|not found/i)
  if ((await nf.count()) === 0) throw new Error("another client's assessment did not 404 for Marcus")
  await shoot(page, "04-coach-other-clients-assessment.png", {
    title: "Another client's assessment stays closed",
    subtitle:
      "Marcus opening the link to an assessment for a client NOT assigned to him: not found. The routes behind the " +
      "page refuse the same way (403), including feedback replies and result edits.",
    markers: [await markerOn(page, nf.first(), "Not his client.")],
  })
  await m.close()

  // ── The owner, for contrast ─────────────────────────────────────────────
  await open(op, "/admin/performance-assessments")
  dialog = await openDialog(op, op.getByRole("button", { name: "Assign to athletes" }))
  const ownerAthletes = await emailsIn(dialog).count()
  console.log(`  owner's template picker: ${ownerAthletes} athletes`)
  if (ownerAthletes <= assigned.size) throw new Error("owner should see every client")
  await shoot(op, "05-owner-assessment-picker.png", {
    title: "The owner still sees every client",
    subtitle: "Same picker signed in as Darren (owner). Unchanged: every client in the business is listed.",
    markers: [
      await markerOn(op, dialog.getByText(/@/).first(), `${ownerAthletes} athletes: every client, as before.`, {
        xRef: dialog,
      }),
    ],
  })
  await op.keyboard.press("Escape")

  await open(op, `/admin/programs/${PROGRAM}`)
  dialog = await openDialog(op, op.getByRole("button", { name: "Assign", exact: true }))
  const assignedBadges = await dialog.getByText("Assigned", { exact: true }).count()
  const ownerClients = await emailsIn(dialog).count()
  console.log(`  owner's program picker: ${ownerClients} clients, ${assignedBadges} already assigned`)
  if (assignedBadges !== 2) throw new Error(`expected both clients on Back Build for the owner, saw ${assignedBadges}`)
  await shoot(op, "06-owner-program-assign.png", {
    title: "The owner still sees everyone on the program",
    subtitle:
      `Same “Back Build” picker signed in as Darren. Unchanged: all ${ownerClients} clients, and both clients on the ` +
      "program are marked Assigned (the second is further down the list).",
    markers: [
      await markerOn(op, dialog.getByText("Assigned", { exact: true }).first(), "Already on it; one more below.", {
        place: "right",
        xRef: dialog,
      }),
      await markerOn(op, dialog.getByText(/@/).first(), `${ownerClients} clients: everyone, as before.`, {
        xRef: dialog,
      }),
    ],
  })
} finally {
  if (templateId) {
    const del = await op.request.delete(`${APP}/api/admin/performance-assessments/${templateId}`)
    console.log(`  template ${templateId} deleted: ${del.status()}`)
  }
  await browser.close()
}
