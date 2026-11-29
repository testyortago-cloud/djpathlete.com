"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useMemo, useRef } from "react"
import { cn } from "@/lib/utils"
import { findHubForPath, getAdminNav } from "./admin-nav"
import type { PermissionActor } from "@/lib/permissions/registry"

/**
 * The tab switch at the top of every page that belongs to a sidebar hub
 * (Inbox, Schedule, Ads, Offers…). Each tab is a link to that page's own URL,
 * so bookmarks and email deep links keep working. Rendered once, by
 * AdminLayout, from the same permission-filtered nav the sidebar uses — so a
 * tab someone cannot open is never shown.
 */
export function AdminHubTabs({
  contentStudioEnabled = false,
  actor,
}: {
  contentStudioEnabled?: boolean
  actor?: PermissionActor | null
}) {
  const pathname = usePathname()
  const nav = useMemo(() => getAdminNav({ contentStudioEnabled, actor }), [contentStudioEnabled, actor])
  const hub = findHubForPath(nav, pathname)
  const stripRef = useRef<HTMLElement>(null)

  // On a narrow screen the strip scrolls sideways; bring the open tab into
  // view. Sets scrollLeft rather than calling scrollIntoView, which can also
  // scroll the page.
  useEffect(() => {
    const strip = stripRef.current
    const active = strip?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!strip || !active) return
    const s = strip.getBoundingClientRect()
    const a = active.getBoundingClientRect()
    strip.scrollLeft += a.left - s.left - (s.width - a.width) / 2
  }, [pathname])

  if (!hub?.tabs) return null

  return (
    // p-1 -mx-1: a scroller clips on both axes, and would cut off the frame's
    // ring and shadow. mb-4 keeps the block 72px tall (4px + 48px strip + 4px +
    // 16px), which AdminAiChat and InboxPage subtract from the window height.
    <nav ref={stripRef} aria-label={hub.label} className="-mx-1 mb-4 max-w-full overflow-x-auto p-1">
      <div className="inline-flex gap-1 rounded-xl bg-white p-1 shadow-sm ring-1 ring-border">
        {hub.tabs.map(({ label, href, icon: Icon }) => {
          const active = href === pathname
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 text-sm font-semibold transition-colors",
                active
                  ? "bg-primary text-white shadow-sm"
                  : "text-muted-foreground hover:bg-surface hover:text-foreground",
              )}
            >
              <Icon className="size-4" />
              {label}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
