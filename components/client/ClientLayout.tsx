"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import Image from "next/image"
import { usePathname } from "next/navigation"
import {
  LayoutDashboard,
  Dumbbell,
  ShoppingBag,
  TrendingUp,
  Trophy,
  Video,
  ClipboardCheck,
  User,
  Settings,
  ClipboardList,
  Ticket,
  Heart,
  LogOut,
  MessageCircle,
  MoreHorizontal,
} from "lucide-react"
import { signOut } from "next-auth/react"
import { cn } from "@/lib/utils"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet"
import { InstallPrompt } from "@/components/client/InstallPrompt"
import { PullToRefresh } from "@/components/client/PullToRefresh"
import { NotificationBell } from "@/components/shared/NotificationBell"

const baseNavItems = [
  { label: "Dashboard", href: "/client/dashboard", icon: LayoutDashboard },
  { label: "Messages", href: "/client/messages", icon: MessageCircle },
  { label: "Programs", href: "/client/programs", icon: ShoppingBag },
  { label: "Workouts", href: "/client/workouts", icon: Dumbbell },
  { label: "Favorites", href: "/client/favorites", icon: Heart },
  { label: "Progress", href: "/client/progress", icon: TrendingUp },
  { label: "Achievements", href: "/client/achievements", icon: Trophy },
  { label: "Form Reviews", href: "/client/form-reviews", icon: Video },
  { label: "Assessments", href: "/client/performance-assessments", icon: ClipboardCheck },
  { label: "Questionnaire", href: "/client/questionnaire", icon: ClipboardList },
  { label: "Profile", href: "/client/profile", icon: User },
  { label: "Settings", href: "/client/settings", icon: Settings },
]

export function ClientLayout({ children, flags }: { children: React.ReactNode; flags?: { sessions?: boolean } }) {
  const pathname = usePathname()
  const [moreOpen, setMoreOpen] = useState(false)

  // "My Sessions" appears (after Dashboard) only when the balance flag is on.
  const navItems = flags?.sessions
    ? [baseNavItems[0], { label: "My Sessions", href: "/client/sessions", icon: Ticket }, ...baseNavItems.slice(1)]
    : baseNavItems

  // Bottom tab bar: Dashboard, Form Reviews, Workouts, Progress + More.
  const bottomTabs = [
    navItems.find((n) => n.href === "/client/dashboard")!,
    navItems.find((n) => n.href === "/client/form-reviews")!,
    navItems.find((n) => n.href === "/client/workouts")!,
    navItems.find((n) => n.href === "/client/progress")!,
  ]
  const bottomTabHrefs = new Set(bottomTabs.map((t) => t.href))
  const moreItems = navItems.filter((item) => !bottomTabHrefs.has(item.href))

  // Close "More" sheet on navigation
  useEffect(() => {
    setMoreOpen(false)
  }, [pathname])

  // Register service worker
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch((err) => {
        console.error("SW registration failed:", err)
      })
    }
  }, [])

  const isMoreActive = moreItems.some((item) => pathname.startsWith(item.href))
  // The open tab gets the desktop sidebar's solid fill; a coloured label alone was too faint to see on a phone.
  const tabClass = (active: boolean) =>
    cn(
      "flex flex-col items-center justify-center gap-0.5 min-w-[56px] px-1.5 py-1.5 rounded-xl text-[10px] whitespace-nowrap transition-colors",
      active
        ? "bg-primary text-primary-foreground font-semibold shadow-sm"
        : "font-medium text-muted-foreground hover:bg-surface hover:text-foreground",
    )

  return (
    <div className="min-h-screen bg-surface">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 fixed inset-y-0 left-0 bg-white border-r border-border">
        <div className="px-6 pt-8 pb-5 flex items-center justify-between">
          <Link href="/client/dashboard" className="flex items-center gap-2">
            <Image
              src="/logos/logo-icon-dark.png"
              alt="DJP Athlete"
              width={120}
              height={80}
              className="object-contain"
              style={{ height: 32, width: "auto" }}
              priority
            />
            <span className="font-heading font-semibold tracking-[0.2em] text-[11px] uppercase text-foreground">
              Athlete
            </span>
          </Link>
          <NotificationBell />
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const isActive = pathname.startsWith(item.href)
            const Icon = item.icon
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
                  isActive
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-surface",
                )}
              >
                <Icon className="size-5" strokeWidth={1.5} />
                {item.label}
              </Link>
            )
          })}
        </nav>

        {/* Logout */}
        <div className="px-3 py-4 border-t border-border">
          <button
            onClick={() => signOut({ callbackUrl: "/login" })}
            className="flex w-full items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-surface transition-colors"
          >
            <LogOut className="size-5" strokeWidth={1.5} />
            Logout
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div className="lg:pl-64">
        {/* Mobile notification header */}
        <div className="lg:hidden sticky top-0 z-20 flex items-center justify-between px-4 py-2 bg-white border-b border-border">
          <Link href="/client/dashboard" className="flex items-center gap-1.5">
            <Image
              src="/logos/logo-icon-dark.png"
              alt="DJP Athlete"
              width={80}
              height={54}
              className="object-contain"
              style={{ height: 22, width: "auto" }}
            />
            <span className="font-heading font-semibold tracking-[0.15em] text-[9px] uppercase text-foreground">
              Athlete
            </span>
          </Link>
          <NotificationBell />
        </div>
        {/* pb-28 clears the mobile tab bar; lg:pb-20 keeps the last row clear of the Messages dock. */}
        <main className="p-6 pb-28 lg:pb-20">
          <div className="mx-auto w-full max-w-7xl">
            <PullToRefresh>{children}</PullToRefresh>
          </div>
        </main>
      </div>

      {/* Install prompt */}
      <InstallPrompt />

      {/* Mobile bottom tabs */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 bg-white border-t border-border z-30 pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-around h-16 px-1">
          {bottomTabs.map((item) => {
            const isActive = pathname.startsWith(item.href)
            const Icon = item.icon
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={tabClass(isActive)}
              >
                <Icon className="size-5" strokeWidth={1.5} />
                {item.label}
              </Link>
            )
          })}
          <button onClick={() => setMoreOpen(true)} className={tabClass(isMoreActive)}>
            <MoreHorizontal className="size-5" strokeWidth={1.5} />
            More
          </button>
        </div>
      </nav>

      {/* More menu sheet */}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" className="px-2 pb-8 pt-4 max-h-[70dvh]">
          <SheetHeader className="px-2 pb-2">
            <SheetTitle className="text-sm">More</SheetTitle>
            <SheetDescription className="sr-only">Additional navigation options</SheetDescription>
          </SheetHeader>
          <div className="space-y-1">
            {moreItems.map((item) => {
              const isActive = pathname.startsWith(item.href)
              const Icon = item.icon
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-colors",
                    isActive ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-surface",
                  )}
                >
                  <Icon className="size-5" strokeWidth={1.5} />
                  {item.label}
                </Link>
              )
            })}
            <div className="border-t border-border mt-2 pt-2">
              <button
                onClick={() => signOut({ callbackUrl: "/login" })}
                className="flex w-full items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-surface transition-colors"
              >
                <LogOut className="size-5" strokeWidth={1.5} />
                Logout
              </button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
