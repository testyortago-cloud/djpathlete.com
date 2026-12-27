# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev          # Dev server on port 3050 (Turbopack)
npm run build        # Production build
npm run lint         # Next.js linter
npm run format       # Prettier format
npm run format:check # Check formatting

npm run test         # Vitest watch mode
npm run test:run     # Vitest single run
npm run test:coverage # Coverage report (v8)
npm run test:e2e     # Playwright e2e (Chromium, Firefox, WebKit)
npm run test:integration:selects # Every PostgREST select vs the dev clone's LIVE schema (~15s, read-only)
npm run test:integration:drift   # Dev clone's functions, RLS flags and policies vs the migrations (~1s, read-only)
npm run test:integration:organize # Study's folder, module and body-area functions on the dev clone (~1s, rolled back)
```

Test files live in `__tests__/` with setup in `__tests__/setup.tsx`. E2E tests in `__tests__/e2e/`.

**Run `npm run test:integration:selects` before every merge to `main`, and after applying a migration to the
dev clone.** It is the only check that talks to a real PostgREST. Every DAL unit test mocks it, which is how
G31 shipped an embed hint (`funnels:funnel_id`) that answered `PGRST200` and 500'd the leads inbox for every
tenant while all of them passed. It collects every `.from(...).select(...)` in `lib`, `app`, `components`,
`functions/src` and `render-worker/src`, with the `.order()` columns and the filter columns (`.eq`, `.gte`,
`.in`, `.is`, `.not`, `.filter` and the rest, since G41) applied to it
(`scripts/lib/collect-postgrest-selects.ts`), and runs each with `limit=0`. A fake cannot tell you a column
is missing: G25's refund lookup ordered by one, and its unit fake stamped it on every row; the strategy
critic (G41) filtered on one under `select("*")` for its whole life and never looked at the error. It does
NOT see `.or()`/`.match()` expressions, rpc() calls, write payload columns, or a filter added to a builder
in a later statement. It refuses any database but the dev clone. Two lists in the test file are ratchets, not
allowlists: `KNOWN_REFUSED` (selects production code sends today that the schema refuses — each is a bug
with its impact written down) and `KNOWN_UNRESOLVED` (orders it cannot trace through a helper, and filter
columns passed in as a variable, each with what a human checked, which is probed too). A new entry in either fails the run, and so does an entry that has since been fixed. The
GitHub workflow of the same name reruns it on push to `main`; that is a backstop, since it runs alongside the
deploy, and it needs the `DEV_CLONE_SERVICE_ROLE_KEY` repository secret.

**Run `npm run test:integration:drift` after applying a migration to the dev clone.** The clone is written to by
hand and its `supabase_migrations` ledger does not say what ran: in G46 it listed `00256` while the clone ran
the body from before 00256's review fix, and `00231`'s RLS was simply off. This compares the clone's catalogs
with the migrations (`scripts/lib/migration-state.ts`): each function's code (comments and layout ignored)
and SECURITY DEFINER flag; each RLS flag a plain `ALTER TABLE` sets; and that each policy the migrations
create exists, **by name only** (not its roles or expressions, and not that a dropped one is gone). Dynamic
SQL is invisible to it, so a migration that sets RLS or policies through `EXECUTE` must be declared in
`DYNAMIC` with the tables a human read off it (today: `00274`). `DYNAMIC` and `KNOWN_ABSENT` are ratchets
like the two above. It is read-only and fixed to the clone's project ref, and it needs
`SUPABASE_ACCESS_TOKEN`. No workflow runs it; run it locally.

## Architecture

**Next.js 16 App Router** with route groups:

- `(marketing)/` — Public pages (landing, services, programs, blog)
- `(auth)/` — Login, register, password reset, email verification
- `(admin)/admin/` — Admin dashboard, client management, exercises, programs, AI tools
- `(client)/client/` — Client dashboard, workouts, progress, profile, assessments
- `api/` — REST endpoints for auth, stripe, AI jobs, webhooks, uploads, etc.

**Middleware** (`middleware.ts`) protects `/admin/*` (requires admin role) and `/client/*` (requires auth), redirecting to `/login` with callback URL.

**Path alias:** `@/*` maps to project root (no `src/` directory).

## Data Layer

- **Supabase PostgreSQL** with three client types in `lib/supabase.ts`: browser (public), server (SSR with cookies), service-role (admin ops)
- **Data access layer** in `lib/db/` — one file per table (28 files). All DB queries go through these files.
- **Validators** in `lib/validators/` — Zod schemas for all entities (21 files)
- **Auth:** NextAuth v5 with Credentials provider, JWT strategy, 24-hour sessions. Session includes `id`, `email`, `name`, `role` (admin | client).

## AI System

`lib/ai/` uses Anthropic Claude via `@ai-sdk/anthropic` with a 4-agent orchestration pipeline for program generation:

1. **Profile Analyzer** — Recommends split/periodization from client profile
2. **Program Architect** — Creates training split structure with exercise slots
3. **Exercise Selector** — Assigns exercises from library to slots
4. **Validation Agent** — Validates program for consistency/safety

Embeddings use Hugging Face transformers for exercise matching. Token tracking and retry logic included.

## Design System

- **Tailwind CSS v4** — CSS-based config via `@theme inline` in `app/globals.css`. No `tailwind.config.ts`.
- **Colors:** oklch color space. Primary: Green Azure `oklch(0.30 0.04 220)`, Accent: Gray Orange `oklch(0.70 0.08 60)`. Use semantic classes (`text-primary`, `bg-accent`), never hardcoded hex.
- **Fonts:** Lexend Exa (headings, `font-heading`), Lexend Deca (body, `font-body`), JetBrains Mono (mono, `font-mono`). Applied via CSS `@layer base` rules — no inline `fontFamily` styles.
- **Components:** shadcn/ui (new-york style) in `components/ui/`. Icons from Lucide.
- **Custom CSS vars:** `--success`, `--error`, `--warning`, `--surface` defined in globals.css.
- **Tables — always use `components/ui/data-table.tsx`.** This is the house standard for every list in the app, taken from the Clients list. Never hand-roll a `<table>`: compose `DataTableCard` → optional `DataTableToolbar` → `DataTable` / `DataTableHeader` / `DataTableHead` / `DataTableRow` / `DataTableCell` / `DataTableEmpty` → optional `DataTableFooter`, with `DataTableBadge` (tones: `neutral | success | warning | info | danger`) for status and role pills. The chrome is card `rounded-xl border border-border bg-white shadow-sm`, header `bg-surface/50` with `text-muted-foreground` labels, rows `hover:bg-surface/30`, cells `px-4 py-3`. A page that invents its own variant reads as a different app — that is exactly how `/admin/team` ended up with a grey header bar and square corners. **Exceptions:** `components/emails/*` (HTML email needs inline styles) and `*/print/*` views (own stylesheets).

## Where this product is going — read before designing anything

**The destination is a white-label, multi-tenant SaaS** that coaches run under their own brand, in
the shape of GoHighLevel. Today the app serves DJP Athlete and a small number of coaches, and that
is a waypoint, not the target. Design for the destination; build for today.

**What that means in practice, on every task:**

- **Never add a new `SINGLETON_BUSINESS_ID` reference.** It is in 5 production files (measure it,
  do not trust this number: `git grep -l SINGLETON_BUSINESS_ID <rev> -- '*.ts' '*.tsx' | sed "s/^<rev>://" | grep -v '^__tests__/\|/__tests__/\|^scripts/' | wc -l`):
  `lib/lead-engine/constants.ts` (the definition), `lib/tenancy/platform.ts` (the seam),
  `lib/tenancy/resolve.ts` (a history comment, not a use), and the two `functions/` twins
  (`functions/src/lib/tenancy-constants.ts`, `functions/src/ads/dal.ts`), which cannot import
  `lib/`. The filter above gained `/__tests__/` on 2026-09-05: without it the command also counted
  `functions/src/ads/__tests__/dal.test.ts` and reported 6. Every other caller goes through
  `platformBusinessId()`, whose doc comment is the inventory;
  `__tests__/lib/tenancy/platform-inventory.test.ts` fails if a caller is missing from it, if
  `app/api/quiz/submit/route.ts` ever starts calling it, or if the inventory names a file that
  stopped. That count going to zero is the real progress bar. Adding to it is moving backwards.
- **Every new table gets `business_id`. Every new reader gets a tenant predicate.** A reader with no
  predicate is not "fine while there is one tenant" — it is a leak with a fuse in it, and this repo
  has already had to make `/admin/ads` owner-only because of exactly that.
- **A column with no writer is a labelling gap, not a feature.** Name the reader before adding one.
- **When a tenant genuinely cannot be resolved yet, go through `lib/tenancy/platform.ts`** rather
  than writing the constant inline, and say honestly which KIND of seam it is. That file's value is
  that it is a truthful inventory.
- **Prefer per-tenant rows over environment variables** for anything a coach owns. An env var is a
  single-tenant assumption wearing a config file's clothes — that is precisely what
  `coach_calendar_connections` replaced for Calendly.

**Do not over-build for it either.** The product today has one real tenant and a handful of coaches.
Do not add agency hierarchies, tenant switchers, plan tiers or billing abstractions before there is
a customer for them. The rule is: *make the scalable choice when the cost is the same, and flag the
expensive ones rather than silently taking them.*

**Known tension, unresolved.** An existing invariant says "do NOT elaborate the permissions system
further — no presets, no staff-vs-editor tiers, no business switcher; this product is one coach per
tenant." That still holds for *within* a tenant, but a SaaS may need agency-style access *across*
tenants. Do not resolve this by drifting — it is a scoping decision, and it belongs in the SaaS
direction spec, not in a task that happens to touch permissions.

**Three things a white-label SaaS needs that do not exist yet**, so nobody assumes they do: self-serve
signup for a coach (only `/register` for athletes exists), per-tenant subscription billing (Stripe is
wired for selling programs to clients, not subscriptions to coaches), and an athlete-facing booking
surface with nobody else's name on it (Calendly's confirmation email comes from
`notifications@calendly.com` at every tier and cannot be branded).

## Key Patterns

- Supabase client: Remove `Database` generic to avoid type conflicts; cast results in DAL instead
- Component organization: `components/{ui,public,client,admin,forms,auth,shared,providers}/`
- Types in `types/database.ts` define comprehensive enums (UserRole, ExerciseCategory, TrainingIntent, SplitType, MovementPattern, etc.)
- Forms use React Hook Form with Zod resolvers
- Rich text editing via TipTap
- Drag-and-drop via @dnd-kit
- Charts via Recharts
- Notifications via Sonner
- Animations via Framer Motion

## Strategy Team Agents

Four agents coordinate through a weekly brief: Chief (Sun 10:00 UTC) → SEO / Ads / Social specialists. Each persists a memo row in its own `*_agent_memos` table.

- **Brief consumption.** Specialists call `latestApprovedBrief(supabase)` from `lib/db/strategy-briefs.ts` and stamp `brief_id`, `brief_alignment_score` (1-10), `ran_without_brief` on every memo. `brief.dont_do[]` is a hard guardrail (word-boundary regex in `scoreBlogVsBrief`; `brief_dont_do` rejection in SEO + Ads execute steps).
- **Calibrated confidence + dissent.** Every memo has `agent_confidence` (1-10) and `dissents_from_brief` + `dissent_reason`. Treat `agent_confidence ≤ 4` as actionable for human review. Chief memo uses `confidence` + `dissents_from_critic`.
- **Outcome scoring.** Outcome trackers compute `impact_score` (-100..100) per measured memo against the `agent_tool_baselines` running P95. `n_measured < 5` yields warm-up score `±50`. Updated on every batch.
- **Self-critique.** Chief, SEO, Ads run a cheap Haiku second pass via `runSelfCritique` after the main Sonnet call. If `shouldReRunAfterCritique(critique, confidence)` returns true (=== `should_revise` AND confidence ≤ 7), the main reason runs once more with objections appended. Notes persist on `*.self_critique_notes`. Social skips this — already has writer→reviewer. Feature flag: `agent_self_critique_enabled` in `system_settings` (default true).
- **Few-shot examples.** Read from `prompt_templates` via `readFewShots(supabase, scope, category)`. Scopes: `(global, chief_strategist)`, `(global, seo_agent)`, `(global, ads_agent)`, `(social, <platform>)`. `performance-learning-loop` writes the column; agents read it through `fewShotsBlock(examples)`.
- **functions/ ↔ lib/ boundary.** `functions/` has `rootDir: "src"` and cannot import from `lib/`. Helpers used in both runtimes (self-critique, few-shots, outcome-scoring) exist as twin copies: `functions/src/lib/*.ts` + `lib/agents/*.ts` or `lib/social/*.ts`.

## Insights Subsystem (broader-automations)

Five non-content-engine watchdogs surface under `/admin/insights/*`. Each follows the pattern: Firebase `onSchedule` → POST to `/api/admin/internal/<slug>` → pure aggregator in `lib/automation/<name>.ts` → snapshot row in a per-phase table. All gated by per-cron flags in `system_settings` (default `false`).

- **Client risk** (`clientRiskScanCron` daily 05:00 UTC) — `client_engagement_snapshots`, scorer in [lib/automation/client-risk-scorer.ts](lib/automation/client-risk-scorer.ts). Surfaces in Daily Pulse.
- **Revenue digest** (`revenueDigestCron` Mon 13:00 UTC) — `revenue_snapshots`, aggregator in [lib/automation/revenue-aggregator.ts](lib/automation/revenue-aggregator.ts). MRR derives from `subscriptions × programs.price_cents` normalized monthly.
- **Automation health** (`automationHealthCron` daily 08:00 UTC) — `cron_runs` + `automation_health_snapshots`, scanner in [lib/automation/automation-health-scanner.ts](lib/automation/automation-health-scanner.ts). Emails on `critical`. Twin helper `logCronStart`/`logCronEnd` lives in both `lib/db/cron-runs.ts` and `functions/src/lib/cron-runs.ts` — wire into individual crons opportunistically.
- **Content attribution** (`contentAttributionCron` Sun 22:00 UTC) — `content_attribution_snapshots`, first-touch-landing joiner in [lib/automation/content-revenue-joiner.ts](lib/automation/content-revenue-joiner.ts). Joins `blog_posts × gsc_query_daily × marketing_attribution × payments`.
- **Inbox SLA** (`inboxSlaCron` Mon-Fri 06:00 UTC) — `inbox_sla_snapshots`, aggregator in [lib/automation/inbox-sla-aggregator.ts](lib/automation/inbox-sla-aggregator.ts). Pulls from GHL, degrades gracefully when GHL isn't configured (`fetch_status='degraded'`). Surfaces in Daily Pulse.

Plan + reconciliation notes live in `docs/superpowers/plans/2026-05-16-broader-automations.md`.

## Sequence management

`/admin/sequences` (on/off switch per row) and `/admin/sequences/[key]` (same switch, plus a full step editor) closed gap #11 — see `docs/full-engine-scope-vs-built.md` §4. Two facts from migration `00256` that are easy to re-break without reading the SQL:

- **The tick is gated on the sequence being ON, and the gate has to stay INSIDE `claim_sequence_runs`, before the claim.** The RPC joins `sequences` and requires `q.status = 'active'` in the same `WHERE` that selects rows to claim — it used to filter only on the run's own status, so "paused" stopped new arrivals but not people already inside. The claiming `UPDATE` also does `attempts = attempts + 1`, and the runner destroys a run once it hits `MAX_ATTEMPTS`. Move this check into the runner (post-claim) instead of the RPC (pre-claim) and every held run's `attempts` climbs on every tick, destroying all of them within minutes — the 73-run incident again, this time caused by the safety feature.
- **Removing a step cascades `sequence_messages` away with it** (`sequence_messages_step_id_fkey`), deleting the record of real messages already sent to real people. `save_sequence_steps` refuses the whole save if any step being dropped has a `sequence_messages` row, and the step editor (`StepEditor.tsx`) disables that step's own remove button and says why — both checks exist because the SQL refusal alone would surface as an unexplained 500.

## Funnel & landing-page previews

Three routes render a funnel page, and they are NOT interchangeable:

| Route | Reads | Who | Notes |
|---|---|---|---|
| `/go/<slug>[/<step>]` | published version rows | public | `?preview=1` lets admin/staff see an unpublished FUNNEL, but still only published version rows — it cannot show a draft |
| `/funnel-preview/<stepId>` | `funnel_steps.project_data` (draft) | admin/staff | the builder's iframe. Keyed by step id, carries `?edit=1` for the canvas |
| `/preview/<slug>[/<step>]` | `funnel_steps.project_data` (draft) | admin/staff | full screen, in its own tab. Mirrors `/go`'s path shape so `funnelBasePath` alone walks the funnel in draft |

- **One shared renderer.** Both draft routes call `renderDraftPreview` in [lib/funnels/preview-render.ts](lib/funnels/preview-render.ts), which runs the same `loadCatalogues → resolveDoc → publishGate → reassemble → compileFunnelStep` sequence publish runs. Never hand-roll a second copy: preview and publish disagreeing about one document is this subsystem's worst failure mode.
- **Base-path rewriting is the whole trick.** `renderCtaTarget`'s `step` case builds `` `${ctx.funnelBasePath}/${stepSlug}` ``, so passing `previewBasePath(slug)` rewrites every in-funnel button with no renderer change. Helpers in [lib/funnels/preview-path.ts](lib/funnels/preview-path.ts).
- **Test runs write nothing.** `/preview` sets `FunnelRenderContext.testRun`, which points the form at `/api/funnels/preview-submit`. That route validates against the DRAFT (the live route can't — `getPublishedFormConfig` is null before publish) and performs **zero writes**: no submission row, lead, contact, consent row, email or Stripe session. An `is_test` column was considered and rejected — `funnel_submissions` has seven read sites plus the attribution join. A test asserts the route's source contains no write path.
- **Only the form island can write.** `checkout`, `event` and `booking` islands are pure `<Link>` navigation, so a preview cannot spend money; clicking one simply leaves the preview.
- **Gates fail closed and answer 404**, never a redirect — `middleware.ts` covers only `/admin/*` and `/client/*`, so these routes gate themselves.

### Converting between a landing page and a funnel

A landing page and a funnel are ONE ROW with a different `kind`, and (since 2026-09-08) the owner can
move a row between the two boards from either card. Two rules make that safe, and neither may be
relaxed without reintroducing a bug this repo has already shipped once:

- **Conversion is `POST /api/admin/funnels/[id]/convert`, never the PATCH body.** `PATCH
  /api/admin/funnels/[id]` still 400s any body that so much as NAMES `kind`, checked on the RAW body
  because Zod would strip it and answer 200. That refusal is not vestigial — it is what stops the
  conversion and the publish sharing one handler, where the only thing separating them is the order
  two `if`s run in. The old two-request bypass (demote a broken multi-page funnel to a "page", then
  `PATCH {status:"published"}`, which this route family allows for a page) put a funnel live with
  three of four pages never built. `__tests__/app/api/admin/funnels/patch-route.test.ts` pins it.
- **"A landing page is one page" takes TWO guards, not one.** `funnel → page` requires exactly one
  step, AND `POST /api/admin/funnels/steps` refuses a `kind='page'` parent. The second is easy to
  miss and was missing until 2026-09-08: the convert guard counts steps at ONE INSTANT, so on its own
  nothing stops the row growing a second page the next request. `funnels.kind` is stored, not derived
  (migration `00205` says so outright), and no constraint or trigger enforces the count.
  Why it matters beyond tidiness: a `kind='page'` row has two doors to publication a funnel does not
  — `PATCH /api/admin/funnels/[id]` accepts `{status:"published"}` for a page, and
  `steps/[stepId]/publish` flips a page's row LIVE as a side effect of publishing any one step. So a
  multi-page "landing page" could go public with its extra pages unbuilt: the
  live-funnel-whose-own-buttons-404 state, reached without ever touching a funnel.
  `page → funnel` is unguarded — one step is a legal funnel.
- **The convert guard is not atomic.** It reads the step count and then writes, with no constraint
  underneath. Two concurrent admin writers can still produce a two-step page; it is recoverable
  (convert back, delete the page, convert again) and has not been given locking. Do not describe it
  as airtight.

`status` is preserved across a conversion, deliberately: the row keeps the same single step and the
same published version, so `/go/<slug>` serves exactly what it served before. `scripts/restore-funnel-kind.mjs`
does the same operation against an env file for cases where a browser is not available.

## Audit Logs

Append-only trail of mutations, auth events, automation runs, and billing webhooks in `audit_logs` (migration `00152_audit_logs.sql`). Eleven categories: `auth | admin_write | admin_read_sensitive | client_action | support | commerce | billing | marketing | compliance | automation | system`.

- **Write path:** `lib/audit/record.ts` exposes `recordAudit()` (fire-and-forget; resolves actor from `auth()` or accepts an `actor` override for system / cron / webhook writes). Admin route handlers use `withAudit()` from `lib/audit/with-audit.ts` to auto-record success / denied (401/403) / failure based on response status. For routes where the slug depends on payload (e.g. assignment status change, injury resolved, booking lifecycle), use inline `recordAudit()` after the DB write.
- **Action taxonomy:** Closed set of ~100 slugs in [lib/audit/actions.ts](lib/audit/actions.ts). Adding new events means adding rows there.
- **Metadata scrubbing:** `lib/audit/scrub.ts` redacts `password / token / secret / api_key` at any depth (snake_case + camelCase) and caps serialized metadata at 8KB.
- **Read path:** Admin-only `/admin/audit-logs` page (server component) with category / outcome / actor / target / date / free-text filters. API at `/api/admin/audit-logs`. 24h-failure alert strip at the top links to the filtered view.
- **Retention:** Daily `auditLogRetentionCron` (03:00 UTC) prunes rows older than `audit_log_retention_days` (default 365). Feature flag `cron_audit_log_retention_enabled` defaults **TRUE** because unbounded growth is a real cost concern — flip off only for compliance investigations. Twin: `lib/db/audit-logs.ts:pruneAuditLogs` ↔ `functions/src/lib/audit-logs.ts:pruneAuditLogs`. Cron is in the `automation-health-scanner` expected list so silent failures surface in the daily watchdog.
- **What is NOT audited (and where to find it):** per-set workout logs → `tracked_exercises`; public page visits → `marketing_attribution`; per-page client navigation → `client_engagement_snapshots`; AI prompt content → `ai_generation_log`. The audit row references those via `metadata.training_session_id` / `metadata.ai_generation_id` etc. when relevant.

Plan + reconciliation notes live in `docs/superpowers/plans/2026-05-16-audit-logs.md`.

## Environment Variables

See `.env.example` for required variables: Supabase, NextAuth, Stripe, Anthropic, GoHighLevel, Resend, Firebase credentials.
