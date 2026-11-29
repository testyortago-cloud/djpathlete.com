import { SINGLETON_BUSINESS_ID } from "@/lib/lead-engine/constants"
import { createServiceRoleClient } from "@/lib/supabase"

/**
 * The platform's OWN business -- the tenant that owns darrenjpaul.com.
 *
 * This is a SEAM, not a resolution, and the distinction is the point. Several
 * different reasons land a call site here, and they are NOT the same claim --
 * conflating them is exactly the kind of stale invariant this file has
 * already been bitten by twice, so each is named explicitly rather than
 * folded into one list.
 *
 * GENUINELY CANNOT RESOLVE A TENANT YET -- the caller has no session, no
 * connection row, and no column to key off:
 *   - the pipeline reconciler's payments half
 *     (lib/automation/pipeline-reconcile.ts) -- not because the reconciler
 *     itself lacks a businessId (it iterates real businesses in a loop and
 *     knows exactly which one it is on), but because `payments` has no
 *     `business_id` column at all. No business other than the platform's own
 *     can ever legitimately claim a payment today, so this is
 *     correct-by-construction rather than a caller unable to resolve.
 *   - the Host boundary's own fallback (lib/tenancy/public.ts). Since phase 4
 *     every public surface resolves through `resolvePublicTenant()`, which
 *     reads `business_domains` by the request's Host and reaches this only
 *     when no row claims the host, when the table is missing (an incident
 *     since 00240, audited), or when the read failed. Its callers are
 *     inventoried in that file, not here.
 *   - the public lead-capture surfaces, the marketing pages and the server
 *     components that render their consent wording all resolve through the
 *     Host boundary above since phase 4 (2026-09-05); none calls this
 *     directly any more. NOT on the boundary's list either, deliberately:
 *     app/api/quiz/submit/route.ts. It is public too, but it has a row to
 *     inherit from — the attempt the quiz progress route created — so it
 *     resolves rather than calling anything.
 *   - the Daily Brief email's booking section, in lib/analytics/daily-pulse.ts
 *     -- threaded from there into the bookings section builder's own
 *     `businessId` parameter, not called a second time inside it.
 *     `POST /api/admin/internal/send-daily-pulse` is guarded by
 *     `INTERNAL_CRON_TOKEN`, not a session -- there is no `auth()` call to
 *     resolve an admin tenant from, and the digest composes every section
 *     builder in one `Promise.all` for a single `COACH_EMAIL` recipient, not
 *     per business. Every sibling builder in that same digest (coaching,
 *     revenue funnel, client risk, inbox SLA) is equally unconverted;
 *     scoping just the bookings section's signup count to a real tenant
 *     while the rest of the email stays platform-wide would not make the
 *     digest multi-tenant, only inconsistent.
 *   - the bookkeeping income-sync cron's `event_signups` arm
 *     (app/api/admin/internal/bookkeeping-income-sync/route.ts, calling
 *     `listPlatformIncome` in lib/db/bookkeeping.ts). Guarded by
 *     `INTERNAL_CRON_TOKEN` like the Daily Brief above -- no session, so no
 *     admin tenant to resolve. `bookkeeping_books` and every table under it
 *     carry no `business_id` column at all, so "the primary business book"
 *     this cron posts into is not per-coach today; scoping the ONE arm of
 *     its five-table read that does have a tenant column
 *     (`event_signups`, since migration 00252) to anything other than the
 *     platform's own business would read as if a second business's camp
 *     signups belonged to the platform's books, which is worse than the
 *     unscoped four arms next to it. The admin-triggered preview of the same
 *     read (`POST /api/admin/bookkeeping/import-platform`) DOES have a
 *     session and resolves a real admin tenant via
 *     `resolveAdminTenantForRequest` instead -- this seam is the cron path
 *     only.
 *
 *     RECONCILING that with `resolveAdminTenantForRequest` giving an admin
 *     EVERY business as a choice: this phase strictly NARROWED that preview
 *     route rather than widening it -- pre-phase `listPlatformIncome` was
 *     fully unscoped, reading every business's event signups regardless of
 *     which tenant the admin had selected. It writes nothing (a preview:
 *     drafts and warnings only, no insert), so this is not a privilege
 *     escalation. But the preview is now MIXED SCOPE -- one arm per-tenant,
 *     four still platform-wide -- which reads more authoritative about "this
 *     business's income" than it is. Reconciling that belongs to the
 *     bookkeeping phase, not this one.
 *   - the assessment submission's lead capture
 *     (app/api/assessment/submit/route.ts, gap #14 then G21). The route DOES
 *     have a session -- it 401s without one -- but the session carries a
 *     userId only. `users` has no `business_id` column and there is no
 *     per-coach relationship to resolve a client's own tenant from today.
 *     The capture this enables needs some businessId, and every client's
 *     contact row was itself filed under this same seam already (a
 *     first-time payer's Stripe checkout capture, above), so this agrees
 *     with how that row was filed rather than guessing a second tenant.
 *
 *     CHANGED 2026-09-21 (G21). This route used to ATTACH only --
 *     `findContactByIdentifiers` plus `recordEventForExistingContact`,
 *     never minting -- under the 8 Sept ruling, and this comment described
 *     it that way while pointing at that gap's design doc §2.3 "for why the
 *     route must never mint one". The owner reversed that ruling: the route
 *     now calls `captureLead` and mints, exactly like the questionnaire
 *     below. The ruling's own rationale had expired -- it argued from
 *     "`contacts.user_id` has no originating writer … 0 of 170", and G04
 *     gave the column a writer and backfilled it to 43 of 170. Do not
 *     restore the attach-only shape from that design doc; it is superseded,
 *     and the doc has not been rewritten.
 *   - the questionnaire submission's lead capture
 *     (app/api/questionnaire/route.ts, gap G20). The SAME situation as the
 *     assessment route directly above, for the same reason: it 401s without a
 *     session, the session carries a userId only, `users` has no
 *     `business_id`, and there is no per-coach relationship to resolve a
 *     client's own tenant from today.
 *
 *     It USED to differ from that route in one way, which was a product
 *     decision and not a tenancy one: this route minted a contact when none
 *     matched, where the assessment route attached only to one that already
 *     existed. G21 closed that gap on 2026-09-21 -- the assessment route
 *     mints too, through the same `captureLead`. The two are now identical
 *     in both respects, and both file here.
 *
 * CORRECT BY CONSTRUCTION -- the caller could be asked to resolve a tenant
 * and the answer would still be the platform's own. Not a placeholder
 * awaiting a later phase:
 *   - the GHL booking webhook's BUSINESS
 *     (app/api/webhooks/ghl-booking/route.ts). Listed above as "cannot
 *     resolve yet" until phase 2; that was the wrong shelf. Nothing later
 *     will give this route a per-coach tenant to find.
 *   - the GHL booking webhook's HOST (app/api/webhooks/ghl-booking/route.ts),
 *     via platformHostId() below. Not a caller that cannot resolve: the GHL
 *     calendar is the one Calendly REPLACES, it will never be per-coach, and
 *     so the platform's own host is the right answer rather than a placeholder
 *     awaiting a later phase. In phase 2 the Calendly webhook ROUTE stopped
 *     calling it directly — a connection row now carries the host — but its
 *     resolver still does, on the ramp described below. This is not the only
 *     remaining caller.
 *   - the invite claim's plain-team-invite branch
 *     (app/api/public/invite/[token]/claim/route.ts). An invite with no
 *     business_id is a /admin/team invite, which is by definition onto the
 *     platform's own business; the membership row it writes says so.
 *   - the SEO and social agents' JOB BUSINESS: the `businessId` that four
 *     enqueue routes stamp into the job input --
 *     app/api/admin/internal/seo-agent/route.ts (the weekly SEO cron),
 *     app/api/admin/internal/social-agent-cron/route.ts (the Tue/Thu social
 *     cron), app/api/admin/social/agent/run/route.ts (a manual run) and
 *     app/api/admin/social/share/route.ts (Share to LinkedIn from a blog post
 *     or newsletter issue). The
 *     Firebase agents read it to decide whose owners get the agent's in-app
 *     alert (G35). Every table those agents read or write -- `blog_posts`,
 *     `gsc_query_daily`, `content_calendar`, the SEO and social agents' memo
 *     tables, `social_posts`, `platform_connections`, `strategy_briefs`,
 *     `notifications` -- has no `business_id`, and their subject is
 *     darrenjpaul.com's own search and blog data, so the platform is the
 *     answer rather than a placeholder. The two crons have no session. The
 *     two manual routes HAVE one and still must not resolve the admin's selected
 *     business: an operator with a coach's business selected would stamp
 *     that coach, whose owners would then be alerted about the platform's
 *     blog. The functions never default a missing `businessId` (a job
 *     enqueued before G35); they skip the alert and log why.
 *   - the newsletter send's JOB BUSINESS (lib/newsletter/send-newsletter.ts),
 *     stamped into the `newsletter_send` job for the same reason. The
 *     function files the recipients a batch failed on under it, in
 *     `newsletter_deliveries` (migration 00291), for the working-hours retry.
 *     `newsletters` and `newsletter_subscribers` have no `business_id`: ONE
 *     list, the platform's own (see getActiveSubscribers), so the platform is
 *     the answer. It is called from the Send button and from the scheduled
 *     runner, and the Send button must not stamp the admin's selected business
 *     either. The function never defaults a missing `businessId`; it leaves
 *     those recipients unqueued and logs why. The function also files every
 *     person an accepted batch reached there (migration 00292), for the
 *     newsletter's results. The newsletter list
 *     (app/(admin)/admin/newsletter/page.tsx) and the newsletter's own page
 *     (app/(admin)/admin/newsletter/[id]/edit/page.tsx) read the queue's
 *     status and the results under the same business, because the list itself
 *     is that one platform list whichever business the admin has selected.
 *
 * A NARROWER VARIANT OF THE SAME SEAM -- the caller DOES resolve a real
 * tenant first, and consults this seam only after that, in one of two ways:
 * as the FALLBACK when that lookup comes back empty, or as a COMPARISON that
 * decides whether the tenant it resolved is the platform's own (the one
 * business that untenanted rows or environment variables describe):
 *   - the Twilio inbound SMS webhook (app/api/webhooks/twilio/inbound/route.ts)
 *     resolves the tenant from the `To` number via `getBusinessBySmsNumber`
 *     first -- the only tenant evidence an inbound SMS carries -- and falls
 *     back to this only when no business claims that number. That fallback is
 *     the ORDINARY case today, since `sms_sender_phone` defaults to `''` and
 *     the platform's own number still lives in the environment, not in a
 *     per-coach row.
 *   - the chat assistant's booking offer (lib/calendly/config-for-business.ts).
 *     The OUTBOUND twin of the Calendly resolver below, and it reaches this
 *     for the same reason: `CALENDLY_API_TOKEN`, `CALENDLY_EVENT_TYPE_URI` and
 *     `CALENDLY_SCHEDULING_URL` name exactly one Calendly account, the
 *     platform's own. It resolves the conversation's tenant first — a
 *     `booking_hosts` row, then that host's `coach_calendar_connections` row —
 *     and consults this ONLY to decide whether the business with no connection
 *     is the one those environment variables legitimately describe. A
 *     different business gets nothing rather than the platform's calendar,
 *     because handing it over would show that coach's visitors the platform's
 *     free times and book them into the platform's diary. Warned on every use,
 *     like the inbound ramp. Until G19b (2026-09-20) the chat did not call
 *     this at all: it read the three variables directly and had no tenant in
 *     the question.
 *   - the chat assistant's FAQs, programmes and testimonials
 *     (lib/lead-engine/chat/facts.ts, G35). `faqs`, `programs` and
 *     `testimonials` have no `business_id` column, so every row in them is the
 *     platform business's own. The reader already HAS a real tenant -- the
 *     conversation's, stamped from the Host when it was created -- and
 *     consults this ONLY to decide whether that tenant is the business those
 *     rows describe: the same question lib/calendly/config-for-business.ts
 *     asks of its environment-configured calendar. Another business gets
 *     NOTHING, before any query -- never the platform's prices, or its
 *     clients' words, presented as that coach's. That is the owner's ruling,
 *     not a placeholder, and nothing is ever filed under this id here. When
 *     those tables gain a tenant column the gate becomes a predicate and this
 *     entry goes.
 *   - the Calendly webhook's tenant resolver (lib/bookings/calendly-tenant.ts)
 *     matches the delivery's event type against `coach_calendar_connections`
 *     first, and reaches this pair only for the single event type named by
 *     CALENDLY_EVENT_TYPE_URI. That is a deploy ramp, not a default: migrations
 *     reach production on push to main while Vercel is still building, so
 *     without it every real booking would be dropped in the window between the
 *     deploy and the owner clicking Connect. Its use is console.warn'd, and an
 *     event type matching NEITHER is ignored rather than filed here.
 *   - the funnel page's live FAQ list and live testimonial feed
 *     (components/funnels/islands/FaqIsland.tsx and
 *     components/funnels/islands/TestimonialsIsland.tsx), since G35. Neither
 *     `faqs` nor `testimonials` has a `business_id` column: every row in them
 *     is the platform's own, written for darrenjpaul.com. The island does not
 *     resolve a tenant itself -- the route that renders it already has one
 *     (/go from the Host; /preview and /funnel-preview from the admin
 *     session) and hands it down on the render context -- and it consults
 *     this ONLY to decide whether that business is the one those rows
 *     describe. Any other business gets nothing rather than the platform's
 *     rows, the same call the chat's booking offer above makes: a coach's
 *     visitors must not read the platform's answers or its athletes' quotes
 *     as that coach's own. Deliberately NOT `resolvePublicTenant()` inside
 *     the island (the event island did that until the G35 review moved it
 *     onto the render context too): on the two preview
 *     routes the Host is the admin's, not the funnel's, so a platform admin
 *     previewing a coach's page would see the platform's rows while the live
 *     page on the coach's host showed none -- preview and live disagreeing
 *     about one document, which is this subsystem's worst failure.
 *   - the funnel builder's catalogue and publish gate
 *     (lib/funnels/sections/resolve.ts, in `liveFeedsAvailableFor`), since
 *     G35 -- the gate's half of the island entry directly above.
 *     `loadCatalogues` asks it, and so does the draft preview for the
 *     builder canvas's note on a live section, so the canvas and the gate
 *     cannot disagree about a business. It already has the
 *     admin's tenant, and consults this only to decide whether that tenant
 *     may use the platform's live FAQ and testimonial feeds. Any other
 *     business gets no FAQ page keys (the table is not even read) and
 *     `liveFeedsAvailable: false`, so `resolveDoc` reports a live FAQ or live
 *     testimonial section as a blocker the owner can act on. The island is
 *     what guarantees no visitor sees the platform's rows; this is what stops
 *     a new page publishing with a band the island will leave empty.
 *   - the AI page builder's prompt
 *     (app/api/admin/funnels/steps/[stepId]/build/route.ts, in
 *     `loadPageContext`), since G35. It reads the FAQ page keys a SECOND time,
 *     independently of the catalogue, for Block B of the prompt, so it applies
 *     the same rule itself -- a second reader without it would offer a coach's
 *     builder keys the gate then refuses. For any other business it reads no
 *     keys and Block B says the live feeds are unavailable. Block A cannot say
 *     it: Block A is one cached prefix shared by every business.
 *   - the Stripe webhook's purchase capture (app/api/stripe/webhook/route.ts).
 *     One Stripe account serves every business, so the webhook has no
 *     tenant of its own. It resolves the payer's contact row first — the
 *     same lookup its pipeline half already makes — and a repeat buyer's
 *     capture lands on that contact row's business (the OLDEST row when a
 *     lead is shared — see `findContactWithBusinessByIdentifiers` in
 *     lib/db/contacts.ts). A FIRST-TIME payer, who has no contact row
 *     anywhere, falls to this — and so does a payer whose lookup FAILED,
 *     because the capture must not be lost and pre-branch it always filed
 *     here. The route declares `knownContact` outside its own try block for
 *     exactly that reason — `payerBusinessId` is then derived from it, once,
 *     and the capture that follows (G05: it now runs BEFORE the pipeline hook,
 *     because it is what creates a first-time buyer's contact) reads that one
 *     value. The throw path is pinned by
 *     __tests__/api/stripe/webhook-capture-tenant.test.ts ("a contact lookup
 *     that THROWS still leaves the capture with the platform tenant").
 *
 * DELIBERATELY FROZEN PENDING A LATER PHASE -- the caller COULD resolve a
 * real tenant (it has an authenticated admin session), but converting it
 * would mean re-scoping a large, unrelated subsystem as a side effect of a
 * smaller task:
 *   - the Google Ads OAuth callback (app/api/integrations/google-ads/callback/route.ts)
 *     and the rediscover-accounts route (app/api/admin/ads/rediscover-accounts/route.ts),
 *     the two callers of `upsertGoogleAdsAccount`. Both routes DO have an
 *     admin session, but `/admin/ads/settings` and everything under it --
 *     `listGoogleAdsAccounts`, the account-toggle and diagnose routes, and
 *     the Firebase nightly sync cron -- read every account with no business
 *     filter at all. Passing a real per-coach businessId into just the write
 *     path here would connect an account no other screen in that subsystem
 *     could tell apart from the platform's own; converting the whole ads
 *     admin surface to multi-tenant is not this task's claim.
 *
 *     Since 2026-09-04 that seam is at least no longer reachable by a
 *     teammate: `/admin/ads` and `/api/admin/ads` moved into
 *     OWNER_ONLY_PREFIXES and the `ads` PermissionDef was deleted, so the
 *     invite screen can no longer grant it. That is a narrowing of who can
 *     reach the unscoped reader, NOT a scoping of it — the reader is
 *     unchanged. See docs/superpowers/plans/2026-09-04-ads-owner-only.md,
 *     and scope the reader before making it grantable again.
 *
 *     The reader's own default is the same seam: `getActiveGoogleAdsAccounts`
 *     (lib/db/google-ads-accounts.ts) is the one tenant default left in
 *     lib/db, spelled as this function since 2026-09-05, and its five
 *     no-argument callers — lib/ads/agent.ts (twice), lib/ads/ga4-audiences.ts,
 *     lib/ads/conversions.ts, app/api/admin/ads/diagnose/route.ts — are
 *     untouched for the reason above. Scope the subsystem, then the default.
 *
 * THE OUTPUT ITSELF IS KEYED TO ONE HOST -- not a caller that cannot resolve
 * a tenant, and not a placeholder either. A real resolution would make this
 * file WORSE than it is today:
 *   - app/sitemap.ts's event listing AND, since G31 (funnel tenancy, migration
 *     00278), its funnel listing too. Every URL this file emits is built from
 *     the `SITE_URL` constant (`const BASE_URL = SITE_URL`), for every
 *     section — blog, events, shop, funnels, the static pages — not only the
 *     arm whichever phase happens to be touching. Threading the request's
 *     resolved business into `getPublishedEvents` or `listPublishedFunnelSteps`
 *     here would list a second coach's camps, clinics or /go pages at
 *     `darrenjpaul.com`, which is a worse leak than today's single-tenant
 *     sitemap, not a fix. A per-host sitemap needs per-host absolute URLs
 *     throughout the file — blog and shop included — which is a separate
 *     phase than either arm alone.
 *
 * TWINS THAT CANNOT CALL THIS: functions/src/lib/tenancy-constants.ts and
 * functions/src/ads/dal.ts carry the literal because `functions/` has
 * rootDir "src" and cannot import lib/. A grep for the constant finds them;
 * they are the Firebase runtime's copy of this seam, not inline literals in
 * the Next.js app. lib/tenancy/resolve.ts also names the constant, in a
 * history comment about the fallback migration 00246 removed — not a use.
 *
 * Each of those calls this instead of writing the constant inline, so a
 * later phase has ONE greppable place to change per reason, rather than
 * literals scattered across routes. Calling every one of them a "resolution"
 * would be a lie; naming each honestly, and naming WHICH kind, is the whole
 * value.
 *
 * UNTENANTED BY SCHEMA -- NOT callers of this function, and listed here for
 * exactly that reason. Every shelf above is a call site that lands on the
 * platform's business. These readers name no business at all, because the
 * table they read has no `business_id` column to name one with, so "the
 * rows" means every business's rows. They are listed only where more than
 * one business can reach them: through a permission an owner can grant to
 * staff, a public route that resolved a Host tenant, or a job that serves
 * every business. Production has one business (2026-09-23), so none of them
 * leaks today; each is a fuse for the white-label destination, and each
 * names the ledger row that owns the decision.
 *
 * Do not "fix" one by adding a business predicate: there is no column to
 * filter on, and PostgREST answers 42703. Converting a reader means a column,
 * a writer and a backfill first -- and then it leaves this shelf. The
 * platform inventory test fails when a listed read is no longer where this
 * says it is, or when a migration gives its table the column; the live
 * select contract fails when the column appears any other way.
 *
 * NOT entries, named so they do not read as omissions:
 *   - `users` read by one id or one email (the register route, the contact,
 *     inquiry and funnel forms, the funnel checkout). That is identity -- one
 *     login serves every business -- not a business's data. The client
 *     ROSTER is different, and is an entry below.
 *   - `marketing_attribution` read by `session_id`
 *     (`getAttributionBySession`, `getUnclaimedAttribution`): keyed on the
 *     visitor's own cookie, so it returns that visitor's row and no one
 *     else's.
 *   - lib/automation/campaign-revenue.ts. Its `marketing_attribution` read
 *     is by session ids taken from `opportunities` and `contacts` rows
 *     already filtered on `business_id`, so it is correct by construction,
 *     and says so where it reads.
 *   - the platform's own digests and content pipeline: content attribution
 *     (lib/db/content-attribution.ts), the weekly report
 *     (lib/analytics/weekly-report.ts), and the newsletter subscriber deltas
 *     it and the Daily Brief read. They have the Daily Brief's shape
 *     (above): one platform recipient, not a surface a second business
 *     reaches.
 *   - whole subsystems that are untenanted end to end: the blog, the website
 *     CMS, money (payments, orders, subscriptions), analytics, the exercise
 *     library, the client portal, and the social, SEO and AI tables. Each is
 *     one decision, not a reader at a time, and ledger row G36 names them.
 *     `system_settings` (platform flags) and `businesses` (the tenant
 *     registry itself) are not a business's data at all.
 *
 * The entries:
 *   - `getPrograms`, `getAllPrograms` and `getProgramById`
 *     (lib/db/programs.ts) read `programs`. The programme list
 *     (app/(admin)/admin/programs/page.tsx) reaches `getPrograms` and the
 *     programme page (app/(admin)/admin/programs/[id]/page.tsx) reaches
 *     `getProgramById`, both through the `programs` permission, which the
 *     Coach preset grants; the analytics page
 *     (app/(admin)/admin/analytics/page.tsx) reaches `getPrograms` through
 *     `analytics`. `getAllPrograms` is reached only through `loadCatalogues`,
 *     the funnel catalogue entry below (`funnels`). A second business's coach
 *     sees every business's programmes -- most of them private plans named
 *     after an athlete -- and opens any of them by id. G37.
 *   - `getAssignments` and `getAssignmentCountsByProgram`
 *     (lib/db/assignments.ts) read `program_assignments`. The same programme
 *     list: every business's assignments feed its counts and its completion
 *     rate. G37.
 *   - the copy-sources route's GET
 *     (app/api/admin/programs/copy-sources/route.ts) reads `programs`,
 *     `program_assignments` and `users`, behind `programs`. It returns every
 *     active programme with each assignee's full name, so a coach reads
 *     other businesses' client names. G37.
 *   - `getClients` (lib/db/users.ts) reads `users`: the client ROSTER, not
 *     an identity lookup. The assign picker on the programme page reaches
 *     it (`programs`), and it skips the client scoping only the client pages
 *     apply, so every business's clients are offered. The Output Sports
 *     "Link all exact matches" card reaches it too, owner only, and pairs a
 *     business's Output athletes with every business's clients by name. G37.
 *   - `listGrantablePrograms` (lib/db/pipeline.ts) reads `programs`. The
 *     pipeline board (app/(admin)/admin/pipeline/page.tsx) and its grant
 *     route (app/api/admin/pipeline/grant/route.ts) reach it through
 *     `contacts`, which the Coach preset grants. MIXED SCOPE: the board is
 *     the business's own, the programmes it offers are every business's, and
 *     a grant hands one of them out. G37.
 *   - `getContactDetail` (lib/db/contact-detail.ts), its payments leg, reads
 *     `payments` by the contact's `user_id`. The contact record
 *     (app/(admin)/admin/contacts/[id]/page.tsx) reaches it through
 *     `contacts`. `linkContactsToUser` links one login into every business's
 *     contact with that email, so a coach sees another business's payments
 *     for a shared address. The read says so in place. G04.
 *   - `loadCatalogues` (lib/funnels/sections/resolve.ts) reads `programs`
 *     and `session_pack_products` through their DAL readers. The funnel
 *     builder, both publish routes and both draft previews reach it through
 *     `funnels`. A second business's builder offers the platform's
 *     programmes and packs, and a page it publishes can sell them. Its FAQ
 *     read is not an entry: that one consults this seam, on the NARROWER
 *     VARIANT shelf. G31. Since G40 the public funnel checkout sells only a
 *     product the page's own published version offers, active and public,
 *     so its `programs` read is no longer an entry of its own: another
 *     business's programme reaches it only by being put on a page, through
 *     this catalogue or through a publish request's own html (the publish
 *     route does not rebuild html from the document).
 *   - `findAttributionForContact` (lib/db/marketing-attribution.ts) reads
 *     `marketing_attribution` by `user_id`. The Stripe webhook
 *     (app/api/stripe/webhook/route.ts; one Stripe account for every
 *     business) and the booking ingest (lib/bookings/ingest.ts; every
 *     business's bookings) reach it. Once `linkContactsToUser` links one
 *     login to two businesses' contacts, a click id captured on one
 *     business's page attaches to the other's purchase or booking. G42.
 *   - `getActiveSubscribers` and `getAllSubscribers` (lib/db/newsletter.ts)
 *     read `newsletter_subscribers`: one list for every business. The
 *     newsletter pages (app/(admin)/admin/newsletter/page.tsx,
 *     app/(admin)/admin/newsletter/subscribers/page.tsx) reach them through
 *     `blog`, which the Marketing Manager preset grants, and the analytics
 *     page through `analytics`. The public subscribe route resolves a Host
 *     tenant and then writes this list anyway, so a visitor who subscribed on
 *     a coach's host is mailed by the platform's newsletter. G38.
 *   - `getActiveDocument` (lib/db/legal-documents.ts) reads
 *     `legal_documents`. Public surfaces that resolved a Host tenant reach
 *     it: the funnel form (components/funnels/islands/FormIsland.tsx) and the
 *     submission it files (app/api/funnels/submit/route.ts, 00288), the
 *     camp and clinic pages (app/(marketing)/camps/page.tsx,
 *     app/(marketing)/clinics/page.tsx, and each event's own page) and the
 *     event signup and checkout. Every business's customers see, and record
 *     their acceptance of, the platform's waiver. An owner and legal
 *     decision before it is a code one. G43.
 *
 * Left the shelf: S12, the by-id inquiry read, when G45 gave `lead_inquiries`
 * a `business_id` (migration 00280) and the read a predicate on it.
 */
export function platformBusinessId(): string {
  return SINGLETON_BUSINESS_ID
}

/**
 * The platform business's own booking host -- the host half of the seam
 * above, for the GHL webhook listed under CORRECT BY CONSTRUCTION and for the
 * Calendly resolver's ramp.
 *
 * This was `singletonHostId` in lib/db/bookings.ts until phase 2. The body is
 * unchanged, because two parts of it are load-bearing and both read like
 * tidy-up candidates.
 *
 * Returns null rather than throwing on a read failure — a throw here would
 * 500 the booking webhook for what might be a transient read, which is worse
 * than proceeding without a host. But since migration 00243, `bookings.host_id`
 * is NOT NULL: a null return now means the insert that follows WILL fail with
 * 23502 (not_null_violation), and the console.error below is the only
 * diagnostic that survives — without it, "the table doesn't exist" and "there
 * really is no host row yet" are indistinguishable from the 23502 alone.
 * PostgREST resolves a read failure rather than throwing (same as the
 * business_members fan-out read in lib/bookings/ingest.ts), so `error` is
 * checked explicitly here instead of relying on a try/catch that would never
 * fire.
 *
 * Note this is the OPPOSITE contract to
 * `findCoachCalendarConnectionByEventType`, and deliberately so. That read
 * decides WHOSE booking this is, so a failure there must never be mistaken
 * for "nobody's" and it throws. This one only decides which host row to stamp
 * on a booking already known to be the platform's.
 */
export async function platformHostId(): Promise<string | null> {
  const supabase = createServiceRoleClient()
  const { data, error } = await supabase
    .from("booking_hosts")
    .select("id")
    .eq("business_id", SINGLETON_BUSINESS_ID)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error(`[booking-hosts] platformHostId read failed (${error.code} ${error.message})`)
    return null
  }
  return (data as { id: string } | null)?.id ?? null
}
