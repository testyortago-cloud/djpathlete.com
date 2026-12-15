import {
  LayoutDashboard,
  Bot,
  Users,
  Dumbbell,
  ClipboardList,
  FileText,
  Mail,
  CreditCard,
  BarChart3,
  Brain,
  CalendarDays,
  CalendarRange,
  Sparkles,
  Lightbulb,
  Star,
  MessageCircle,
  MessageSquareQuote,
  Video,
  ClipboardCheck,
  CalendarCheck,
  Inbox,
  ShoppingBag,
  Package,
  PackageCheck,
  LayoutTemplate,
  Megaphone,
  Film,
  Layers,
  Target,
  Search,
  Workflow,
  Compass,
  HelpCircle,
  UserSquare,
  GraduationCap,
  TrendingUp,
  Ticket,
  Building2,
  CalendarClock,
  Repeat,
  Ban,
  BookOpen,
  Kanban,
  UsersRound,
  MessagesSquare,
  MessageSquareText,
  ScrollText,
  Gauge,
  Funnel,
  ChartBarDecreasing,
  Newspaper,
  Images,
  NotebookPen,
  Globe,
  Medal,
  Tag,
  LineChart,
  BadgeDollarSign,
  LifeBuoy,
  Plug,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { canAccessPath, type PermissionActor } from "@/lib/permissions/registry"

/** One page. A hub's tabs are NavTabs; so is every plain sidebar link. */
export interface NavTab {
  label: string
  href: string
  icon: LucideIcon
}

/**
 * A sidebar link. With `tabs` it is a HUB: one link that stands for several
 * pages, which `AdminHubTabs` shows as a tab switch at the top of each of
 * them. A hub's `href` is always its first tab's, so the link opens the first
 * page the person can see.
 */
export interface NavItem extends NavTab {
  tabs?: NavTab[]
}

export interface NavSection {
  title: string
  items: NavItem[]
  /** When true, the section is always expanded and renders no toggle. */
  pinned?: boolean
}

export interface AdminNav {
  topLinks: NavItem[]
  groupedSections: NavSection[]
  standaloneLinks: NavItem[]
}

function hub(label: string, icon: LucideIcon, tabs: NavTab[]): NavItem {
  return { label, icon, href: tabs[0].href, tabs }
}

/**
 * EVERY admin page that has a list screen must be reachable from here, as a
 * link or as a hub tab: the pipeline board, the chat assistant and the texts
 * inbox each shipped URL-only once and had to be fixed for it (see
 * admin-nav.test.ts, which checks reachability through `getAllHrefs`).
 *
 * There is no permission field. `filterNavForActor` asks
 * `canAccessPath(actor, href, "GET")` for each link and each tab, which reads
 * the same registry the pages' own guards read. One source of truth.
 */
export function getAdminNav(opts: { contentStudioEnabled: boolean; actor?: PermissionActor | null }): AdminNav {
  const contentItems: NavItem[] = [
    hub("Strategy", Compass, [
      { label: "Weekly Brief", href: "/admin/strategy", icon: Compass },
      { label: "Topic Ideas", href: "/admin/topic-suggestions", icon: Newspaper },
    ]),
    { label: "Blog", href: "/admin/blog", icon: FileText },
    { label: "Newsletter", href: "/admin/newsletter", icon: Mail },
    // Content Studio replaces the three separate social screens when it is on.
    opts.contentStudioEnabled
      ? { label: "Content Studio", href: "/admin/content", icon: Layers }
      : hub("Social", Megaphone, [
          { label: "Posts", href: "/admin/social", icon: Megaphone },
          { label: "Calendar", href: "/admin/calendar", icon: CalendarRange },
          { label: "Videos", href: "/admin/videos", icon: Film },
        ]),
    { label: "Team Media", href: "/admin/team-media", icon: Images },
    hub("SEO", Search, [
      { label: "Search Console", href: "/admin/integrations/gsc", icon: Search },
      { label: "Agent Memos", href: "/admin/seo-agent/memos", icon: NotebookPen },
    ]),
    // Reviews is app + Google reviews; Testimonials is the quotes the site shows.
    hub("Reviews", Star, [
      { label: "Reviews", href: "/admin/reviews", icon: Star },
      { label: "Testimonials", href: "/admin/testimonials", icon: MessageSquareQuote },
    ]),
    // The per-page editors for the public site, kept apart from the marketing
    // tools so the owner can find them without scrolling past those.
    hub("Website Pages", Globe, [
      { label: "FAQs", href: "/admin/marketing/faqs", icon: HelpCircle },
      { label: "About Page", href: "/admin/marketing/about", icon: UserSquare },
      { label: "Athletes Page", href: "/admin/marketing/athletes", icon: Medal },
      { label: "Step Up Packages", href: "/admin/marketing/step-up", icon: TrendingUp },
    ]),
  ]

  const nav: AdminNav = {
    topLinks: [
      { label: "Dashboard", href: "/admin/dashboard", icon: LayoutDashboard },
      // Every place a person writes in. Each tab is a different medium with
      // its own permission: Email is lead inquiries (Gmail), Client Chat is
      // the in-app coach-to-client chat that notification emails deep-link
      // into, Texts is two-way SMS, Website Chat is what visitors asked the
      // public assistant. "Texts", NOT "Messages": two things called Messages
      // was the confusion the SMS route split existed to avoid.
      hub("Inbox", Inbox, [
        { label: "Email", href: "/admin/inbox", icon: Inbox },
        { label: "Client Chat", href: "/admin/messages", icon: MessageCircle },
        { label: "Texts", href: "/admin/sms", icon: MessageSquareText },
        { label: "Website Chat", href: "/admin/chat", icon: MessagesSquare },
      ]),
      // Templates and Usage sit with the assistant, not in Settings: they are
      // the same AI tooling, and Templates is used from program generation.
      // (The registry gives all three to `ai_tools`, but each page is
      // `requireAdmin` today, so staff are bounced either way.)
      hub("AI Assistant", Bot, [
        { label: "Assistant", href: "/admin/ai-assistant", icon: Bot },
        { label: "Templates", href: "/admin/ai-templates", icon: ScrollText },
        { label: "Usage", href: "/admin/ai-usage", icon: Gauge },
      ]),
    ],
    groupedSections: [
      {
        title: "Coaching",
        pinned: true,
        items: [
          { label: "Clients", href: "/admin/clients", icon: Users },
          // Attendance is clients coached here but billed by a partner
          // facility: the coach's own count to check the invoice against.
          // ponytail: Sessions stays first because it is the owner's daily
          // screen, but /admin/schedule and /admin/attendance are admin-only at
          // the page while the registry grants them to `schedule`. A staff
          // member holding `schedule` is bounced from this link and never sees
          // Bookings, which they can open. 0 such staff in prod (2026-11-29).
          // Real fix: make the page guards and the registry agree.
          hub("Schedule", CalendarClock, [
            { label: "Sessions", href: "/admin/schedule", icon: CalendarClock },
            { label: "Attendance", href: "/admin/attendance", icon: Building2 },
            { label: "Bookings", href: "/admin/bookings", icon: CalendarCheck },
          ]),
          { label: "Programs", href: "/admin/programs", icon: ClipboardList },
          { label: "Exercises", href: "/admin/exercises", icon: Dumbbell },
          { label: "Form Reviews", href: "/admin/form-reviews", icon: Video },
          { label: "Assessments", href: "/admin/performance-assessments", icon: ClipboardCheck },
          { label: "Study", href: "/admin/study", icon: GraduationCap },
        ],
      },
      {
        title: "Leads & Sales",
        items: [
          // The sales board, where a lead becomes a client.
          { label: "Pipeline", href: "/admin/pipeline", icon: Kanban },
          // The people the pipeline draws its cards from (`contacts`:
          // marketing and consent). Distinct from Clients, which is `users`:
          // people who can log in and be billed.
          { label: "Contacts", href: "/admin/contacts", icon: UsersRound },
          { label: "Sequences", href: "/admin/sequences", icon: Workflow },
          // One row with a different `kind` (see CLAUDE.md), so one link.
          hub("Funnels & Pages", Funnel, [
            { label: "Funnels", href: "/admin/funnels", icon: Funnel },
            { label: "Landing Pages", href: "/admin/pages", icon: LayoutTemplate },
          ]),
          hub("Ads", Target, [
            { label: "Overview", href: "/admin/ads", icon: Target },
            { label: "Campaigns", href: "/admin/ads/campaigns", icon: BarChart3 },
            // Was "Pipeline", the same word as the sales board above. It is a
            // report: visit -> signup -> booking -> paid, by campaign.
            { label: "Funnel Report", href: "/admin/ads/pipeline", icon: ChartBarDecreasing },
            { label: "AI Agent", href: "/admin/ads/agent", icon: Sparkles },
            { label: "Recommendations", href: "/admin/ads/recommendations", icon: Lightbulb },
            // Was "Products" in Marketing: the programs the ads agent may
            // advertise, not things sold in the shop.
            { label: "Ad Products", href: "/admin/marketing/products", icon: Package },
          ]),
        ],
      },
      {
        title: "Content",
        items: contentItems,
      },
      {
        title: "Money",
        items: [
          // Events first: Session Packs and Memberships are admin-only at the
          // page, so a staff member holding `commerce` who landed on them would
          // be bounced and never see the tabs that do work for them.
          hub("Offers", Tag, [
            { label: "Events", href: "/admin/events", icon: CalendarDays },
            { label: "Session Packs", href: "/admin/session-packs/products", icon: Ticket },
            { label: "Memberships", href: "/admin/memberships/plans", icon: Repeat },
            { label: "Shop Products", href: "/admin/shop/products", icon: ShoppingBag },
            { label: "Shop Orders", href: "/admin/shop/orders", icon: PackageCheck },
          ]),
          hub("Payments", CreditCard, [
            { label: "Payments", href: "/admin/payments", icon: CreditCard },
            { label: "Session Fees", href: "/admin/sessions/fees", icon: Ban },
          ]),
          { label: "Accounting", href: "/admin/books", icon: BookOpen },
          // Campaign Revenue has no permission key of its own: the page is
          // `requireAdmin`, so it rides the registry's default-deny.
          hub("Reports", LineChart, [
            { label: "Analytics", href: "/admin/analytics", icon: LineChart },
            { label: "Campaign Revenue", href: "/admin/insights/campaign-revenue", icon: BadgeDollarSign },
            { label: "AI Insights", href: "/admin/ai-insights", icon: Brain },
          ]),
        ],
      },
    ],
    // Team & Permissions and Audit Logs moved to Settings (both owner-only).
    standaloneLinks: [
      // Owner-only: /admin/integrations is in no registry prefix, so staff never see it.
      { label: "Integrations", href: "/admin/integrations", icon: Plug },
      { label: "How-to Guide", href: "/admin/guide", icon: LifeBuoy },
    ],
  }

  return opts.actor ? filterNavForActor(nav, opts.actor) : nav
}

/**
 * Drop links and hub tabs the actor cannot open, then any hub or section left
 * empty. Reads the same registry as the gate, so a link that is visible always
 * works — a nav item that bounces you reads as a bug, not as a permission
 * boundary. A hub's link moves to its first tab that survived; a hub left
 * with one tab becomes that tab.
 */
export function filterNavForActor(nav: AdminNav, actor: PermissionActor): AdminNav {
  if (actor.role === "admin") return nav

  const allowed = (item: NavTab) => canAccessPath(actor, item.href, "GET")
  const filterItems = (items: NavItem[]): NavItem[] =>
    items.flatMap((item) => {
      if (!item.tabs) return allowed(item) ? [item] : []
      const tabs = item.tabs.filter(allowed)
      // One tab left is not a choice: show that page as a plain link under its
      // own name, so "Ads" never leads someone to a lone "Ad Products" page.
      if (tabs.length <= 1) return tabs
      return [{ ...item, href: tabs[0].href, tabs }]
    })

  return {
    topLinks: filterItems(nav.topLinks),
    groupedSections: nav.groupedSections
      .map((section) => ({ ...section, items: filterItems(section.items) }))
      .filter((section) => section.items.length > 0),
    standaloneLinks: filterItems(nav.standaloneLinks),
  }
}

/** Every page an item leads to: a hub's tabs, or the link itself. */
export function itemPages(item: NavItem): NavTab[] {
  return item.tabs ?? [item]
}

function allItems(nav: AdminNav): NavItem[] {
  return [...nav.topLinks, ...nav.groupedSections.flatMap((s) => s.items), ...nav.standaloneLinks]
}

/** Flattened href list of every reachable page — used by both sidebars to compute the active link. */
export function getAllHrefs(nav: AdminNav): string[] {
  return [...allItems(nav).flatMap((i) => itemPages(i).map((p) => p.href)), "/admin/settings"]
}

/**
 * Pages reached from the Settings page rather than the sidebar. The Settings
 * footer link lights for them, so the sidebar always shows where you are.
 */
const UNDER_SETTINGS = ["/admin/settings", "/admin/team", "/admin/audit-logs"]

export function isSettingsActive(pathname: string): boolean {
  return findActiveHref(pathname, UNDER_SETTINGS) !== null
}

/** Whether a sidebar item should light up: its own page, or any of its hub's tabs. */
export function isNavItemActive(item: NavItem, activeHref: string | null): boolean {
  return activeHref !== null && itemPages(item).some((p) => p.href === activeHref)
}

/**
 * The hub whose tab strip belongs on this page. Only on a tab's own page,
 * never on a page below it (a funnel's builder, an order's detail), where a
 * strip of sibling lists would sit above an editor that is not one of them.
 */
export function findHubForPath(nav: AdminNav, pathname: string): NavItem | null {
  return allItems(nav).find((i) => i.tabs?.some((t) => t.href === pathname)) ?? null
}

/** Longest-prefix active-href resolution. Prevents parent + child both highlighting. */
export function findActiveHref(pathname: string, candidates: string[]): string | null {
  let best: string | null = null
  for (const href of candidates) {
    if (pathname !== href && !pathname.startsWith(href + "/")) continue
    if (best === null || href.length > best.length) best = href
  }
  return best
}
