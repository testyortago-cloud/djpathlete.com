// @vitest-environment node
//
// __tests__/lib/permissions/admin-page-guards.test.ts
//
// A page or route the registry PROMISES to a teammate must not refuse them itself.
//
// The proxy decides who reaches `/admin/<area>` from PATH_PERMISSIONS. A page
// under that area can then call `requireAdmin()`, which lets the owner through
// and redirects everyone else to their home screen. The registry says yes, the
// page says no, and the teammate sees the list, clicks an item, and lands back
// on the list. The registry's own header names this failure: "a teammate sees
// a link that bounces them, which reads as a broken app".
//
// That is exactly what the owner's social-media teammate hit on 2026-09-25 in
// the blog and newsletter editors. Nothing caught it because every page-level
// test mocks the guard it expects to find; none of them asks which guard a page
// SHOULD have. This one walks every admin page, layout and API route and asks.
//
// 2026-11-29: the detector used to see only `requireAdmin()` calls. Most of the
// mismatches were INLINE checks (`if (session.user.role !== "admin")
// redirect(...)`), so 19 pages and 15 routes were invisible to it. The owner
// asked for the guards to match the registry; they were fixed or the registry
// was changed (AI assistant/templates, client chat and the Search Console
// connect routes became owner-only), and both known lists below are empty.
// They are ratchets: an entry is debt with its reason written down, and the
// last test of each block fails when a listed file is fixed and not removed.

import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join, sep } from "node:path"
import { getPermissionDef, resolvePathRequirement } from "@/lib/permissions/registry"

/** Comments name requireAdmin and `role !== "admin"` in prose; only code counts. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
}

/**
 * An owner-only guard: `requireAdmin()` from lib/auth-helpers (a local helper
 * that happens to be named requireAdmin and wraps canAccessAdminPath is NOT
 * one), or an inline `role !== "admin"` check.
 */
function hasOwnerOnlyGuard(source: string): boolean {
  const c = code(source)
  const importsHelper = /import\s*\{[^}]*\brequireAdmin\b[^}]*\}\s*from\s*["']@\/lib\/auth-helpers["']/.test(c)
  return (importsHelper && /\brequireAdmin\s*\(/.test(c)) || /role\s*!==\s*["']admin["']/.test(c)
}

function walk(dir: string, keep: (rel: string) => boolean) {
  return (readdirSync(dir, { recursive: true }) as string[])
    .filter((rel) => keep(rel.split(sep).join("/")))
    .map((rel) => ({ rel: rel.split(sep).join("/"), source: readFileSync(join(dir, rel), "utf8") }))
}

/** `blog/[id]/edit/page.tsx` → `/admin/blog/x/edit`. Route groups vanish; dynamic segments become a literal. */
function routeFor(base: string, rel: string): string {
  const segments = rel
    .split("/")
    .slice(0, -1)
    .filter((s) => !(s.startsWith("(") && s.endsWith(")")))
    .map((s) => (s.startsWith("[") ? "x" : s))
  return [base, ...segments].join("/")
}

const ADMIN_DIR = join(process.cwd(), "app", "(admin)", "admin")
const PAGES = walk(ADMIN_DIR, (rel) => /(^|\/)(page|layout)\.tsx$/.test(rel)).map((f) => ({
  rel: f.rel,
  route: routeFor("/admin", f.rel),
  ownerOnly: hasOwnerOnlyGuard(f.source),
}))

// Admin API routes, plus the upload routes the registry maps (they sit outside
// the proxy, so their own check is the ONLY guard).
const API_DIR = join(process.cwd(), "app", "api")
const ROUTES = walk(API_DIR, (rel) => /^(admin|upload|uploads)\/.*route\.ts$/.test(rel)).map((f) => ({
  rel: f.rel,
  route: routeFor("/api", f.rel),
  ownerOnly: hasOwnerOnlyGuard(f.source),
}))

/** Pages under a staff-granted prefix that still refuse staff. Empty since 2026-11-29. */
const KNOWN_OWNER_ONLY_PAGES: readonly string[] = []

/** API routes under a staff-granted prefix that still refuse staff. Empty since 2026-11-29. */
const KNOWN_OWNER_ONLY_ROUTES: readonly string[] = []

const granted = (route: string) => resolvePathRequirement(route).kind === "permission"

describe("admin page guards agree with the permission registry", () => {
  it("walks a real tree, and the detector sees both guard styles", () => {
    // Presence controls: an empty walk, or a blind detector, passes everything below.
    expect(PAGES.length).toBeGreaterThan(100)
    expect(PAGES.some((f) => f.rel === "blog/[id]/edit/page.tsx")).toBe(true)
    expect(PAGES.find((f) => f.rel === "dashboard/page.tsx")?.ownerOnly).toBe(true) // requireAdmin()
    expect(PAGES.find((f) => f.rel === "messages/page.tsx")?.ownerOnly).toBe(true) // inline role check
    expect(hasOwnerOnlyGuard('// role !== "admin" is prose\nconst x = 1')).toBe(false)
    expect(
      hasOwnerOnlyGuard("async function requireAdmin() { return canAccessAdminPath(u) }\nawait requireAdmin()"),
    ).toBe(false)
  })

  it("no page a teammate can be granted refuses them — beyond the known list", () => {
    const offenders = PAGES.filter((f) => f.ownerOnly && granted(f.route))
      .map((f) => f.rel)
      .filter((rel) => !KNOWN_OWNER_ONLY_PAGES.includes(rel))
    // A new entry here: use requirePermission("<key>") from lib/permissions/guard,
    // the key being whatever the route resolves to — or, if the page cannot work
    // for staff, make the path owner-only in the registry instead.
    expect(offenders).toEqual([])
  })

  it("every entry on the known page list is still a real offender", () => {
    const stale = KNOWN_OWNER_ONLY_PAGES.filter((rel) => {
      const f = PAGES.find((p) => p.rel === rel)
      return !f || !f.ownerOnly || !granted(f.route)
    })
    expect(stale).toEqual([])
  })

  it("the blog and newsletter editors are not on it", () => {
    for (const rel of [
      "blog/new/page.tsx",
      "blog/[id]/edit/page.tsx",
      "newsletter/new/page.tsx",
      "newsletter/[id]/edit/page.tsx",
    ]) {
      expect(KNOWN_OWNER_ONLY_PAGES).not.toContain(rel)
      expect(PAGES.find((f) => f.rel === rel)?.ownerOnly).toBe(false)
    }
  })
})

describe("the Study pages", () => {
  it.each(["study/page.tsx", "study/courses/[id]/page.tsx"])(
    "%s is guarded by requirePermission(\"study\") and not by an owner-only check",
    (rel) => {
      const page = PAGES.find((f) => f.rel === rel)
      expect(page, `app/(admin)/admin/${rel} must exist`).toBeDefined()
      const source = readFileSync(join(ADMIN_DIR, rel), "utf8")
      expect(code(source)).toMatch(/await\s+requirePermission\(\s*["']study["']\s*\)/)
      expect(page?.ownerOnly).toBe(false)
      expect(resolvePathRequirement(page!.route)).toEqual({ kind: "permission", permission: "study" })
    },
  )

  // Every coach reads this line on the team screen; the library is theirs, not one named person's.
  it("the Study permission names no one", () => {
    expect(getPermissionDef("study").description).toBe(
      "Your private course library: courses, overviews, topic pages and questions.",
    )
  })
})

describe("admin API route guards agree with the permission registry", () => {
  it("walks a real tree", () => {
    expect(ROUTES.length).toBeGreaterThan(200)
    // Controls: still owner-only, and owner-only in the registry, so not offenders.
    expect(ROUTES.find((f) => f.rel === "admin/ai-chat/route.ts")?.route).toBe("/api/admin/ai-chat")
    expect(resolvePathRequirement("/api/admin/ai-chat").kind).toBe("owner_only")
  })

  it("no route a teammate can be granted refuses them — beyond the known list", () => {
    const offenders = ROUTES.filter((f) => f.ownerOnly && granted(f.route))
      .map((f) => f.rel)
      .filter((rel) => !KNOWN_OWNER_ONLY_ROUTES.includes(rel))
    // A new entry here: replace the role check with canAccessAdminPath(session.user)
    // (pass `request` too for a route outside the proxy), or make the path
    // owner-only in the registry if the route must stay the owner's.
    expect(offenders).toEqual([])
  })

  it("every entry on the known route list is still a real offender", () => {
    const stale = KNOWN_OWNER_ONLY_ROUTES.filter((rel) => {
      const f = ROUTES.find((r) => r.rel === rel)
      return !f || !f.ownerOnly || !granted(f.route)
    })
    expect(stale).toEqual([])
  })
})

// The registry can only say "this teammate holds `clients`". WHICH clients is
// canViewClient's job (team_member_clients), and the proxy cannot do it. Until
// 2026-11-29 PATCH/DELETE /api/admin/clients/[id] checked only the registry: a
// teammate holding `clients` could set the OWNER's email to their own and sign
// in through a reset — an account takeover — or delete any user. Every route
// that acts on one client record must check the scope itself.
describe("every client-record route checks which client it is", () => {
  const clientRoutes = ROUTES.filter((f) => f.rel.startsWith("admin/clients/[id]/"))

  it("finds the client routes", () => {
    expect(clientRoutes.map((f) => f.rel)).toContain("admin/clients/[id]/route.ts")
    expect(clientRoutes.length).toBeGreaterThanOrEqual(10)
  })

  it("each one calls canViewClient", () => {
    const fs = require("node:fs") as typeof import("node:fs")
    const missing = clientRoutes
      .filter((f) => !/\bcanViewClient\s*\(/.test(code(fs.readFileSync(join(API_DIR, f.rel), "utf8"))))
      .map((f) => f.rel)
    expect(missing).toEqual([])
  })
})

// The owner ruled on 2026-11-29 ("scope both to assigned clients") that
// Performance Assessments and the program assign picker show and accept only a
// teammate's assigned clients. Every route here takes a client id or an
// assessment id, so each one must check the scope itself, as above.
describe("every assessment and program-assign route checks which client it is", () => {
  const SCOPE_CHECK = /\b(canViewClient|canActOnAssessment|resolveClientScope)\s*\(/
  // Routes the program builder page calls with client data, not only assign/give.
  const PROGRAM_ROUTES = [
    "admin/programs/[id]/assign/route.ts",
    "admin/programs/[id]/give/route.ts",
    "admin/programs/[id]/week-access/route.ts",
    "admin/programs/copy-sources/route.ts",
    "admin/assignments/[id]/route.ts",
  ]
  const scoped = ROUTES.filter(
    (f) => f.rel.startsWith("admin/performance-assessments/") || PROGRAM_ROUTES.includes(f.rel),
  )

  it("finds them", () => {
    expect(scoped.map((f) => f.rel)).toEqual(expect.arrayContaining(PROGRAM_ROUTES))
    expect(scoped.length).toBeGreaterThanOrEqual(10)
  })

  it("each one calls a scope check", () => {
    const missing = scoped
      .filter((f) => !SCOPE_CHECK.test(code(readFileSync(join(API_DIR, f.rel), "utf8"))))
      .map((f) => f.rel)
    expect(missing).toEqual([])
  })
})

// The same rule for the pages that render these clients' names. A page has no
// request to refuse, so the check is that it resolves the scope before reading.
describe("every assessment and program-builder page reads through the scope", () => {
  const SCOPED_PAGES = [
    "performance-assessments/page.tsx",
    "performance-assessments/new/page.tsx",
    "performance-assessments/[id]/page.tsx",
    "programs/[id]/page.tsx",
  ]

  it("each one calls a scope check", () => {
    const missing = SCOPED_PAGES.filter((rel) => {
      const source = code(readFileSync(join(ADMIN_DIR, rel), "utf8"))
      return !/\b(resolveClientScope|canActOnAssessment)\s*\(/.test(source)
    })
    expect(missing).toEqual([])
  })
})
