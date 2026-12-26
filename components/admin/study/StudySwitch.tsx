// components/admin/study/StudySwitch.tsx — the top of the four Study pages: its name, and the switch between them.
import type { ReactNode } from "react"
import Link from "next/link"
import { Library, ListChecks, MessageCircleQuestionMark, Puzzle } from "lucide-react"
import { DataTableBadge } from "@/components/ui/data-table"
import { cn } from "@/lib/utils"

const PAGES = [
  { name: "Courses", href: "/admin/study", icon: Library },
  { name: "Topics", href: "/admin/study/topics", icon: ListChecks },
  { name: "Ask", href: "/admin/study/ask", icon: MessageCircleQuestionMark },
  { name: "Gaps", href: "/admin/study/gaps", icon: Puzzle },
] as const

/** Every switch in Study looks like this one: a white frame, and the open tab solid dark with white text. */
export const SWITCH_FRAME = "flex w-full gap-1 rounded-lg bg-white p-1 shadow-sm ring-1 ring-border sm:w-fit"
export const TAB_OPEN = "bg-primary text-white shadow-sm hover:bg-primary hover:text-white"
export const TAB_SHUT = "text-muted-foreground hover:bg-primary/10 hover:text-primary"

export function StudySwitch({
  open,
  openGaps,
  children,
  action,
}: {
  open: (typeof PAGES)[number]["name"]
  /** How many questions are left to study. */
  openGaps: number
  children: string
  /** A button beside the page's name, on the first screen of a phone too. */
  action?: ReactNode
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-xl font-semibold text-primary sm:text-2xl">Study</h1>
          <p className="mt-1 text-sm text-muted-foreground">{children}</p>
        </div>
        {action}
      </div>
      <nav aria-label="Study" className={SWITCH_FRAME}>
        {PAGES.map(({ name, href, icon: Icon }) => {
          const left = name === "Gaps" ? openGaps : 0
          return (
            <Link
              key={name}
              href={href}
              aria-current={name === open ? "page" : undefined}
              aria-label={left > 0 ? `${name}, ${left} to study` : undefined}
              className={cn(
                // On a phone the icon and the number are above the name: beside it, four names do not fit.
                "inline-flex h-14 flex-1 flex-wrap content-center items-center justify-center gap-1 rounded-md px-1 text-sm font-semibold transition-colors sm:h-10 sm:flex-none sm:flex-nowrap sm:gap-2 sm:px-4",
                name === open ? TAB_OPEN : TAB_SHUT,
              )}
            >
              <Icon className="size-4" aria-hidden="true" />
              <span className="order-1 basis-full text-center sm:order-none sm:basis-auto">{name}</span>
              {left > 0 && (
                <DataTableBadge tone="info" className={cn("px-1.5 py-0 sm:py-0.5", name === open && "bg-white")}>
                  {left}
                </DataTableBadge>
              )}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
