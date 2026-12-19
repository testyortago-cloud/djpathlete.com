// components/admin/study/StudySwitch.tsx — the top of the three Study pages: its name, and the switch between them.
import Link from "next/link"
import { Library, ListChecks, MessageCircleQuestionMark } from "lucide-react"
import { cn } from "@/lib/utils"

const PAGES = [
  { name: "Courses", href: "/admin/study", icon: Library },
  { name: "Topics", href: "/admin/study/topics", icon: ListChecks },
  { name: "Ask", href: "/admin/study/ask", icon: MessageCircleQuestionMark },
] as const

export function StudySwitch({ open, children }: { open: (typeof PAGES)[number]["name"]; children: string }) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-heading text-xl font-semibold text-primary sm:text-2xl">Study</h1>
        <p className="mt-1 text-sm text-muted-foreground">{children}</p>
      </div>
      <nav
        aria-label="Study"
        className="flex w-full gap-1 rounded-lg bg-white p-1 shadow-sm ring-1 ring-border sm:w-fit"
      >
        {PAGES.map(({ name, href, icon: Icon }) => (
          <Link
            key={name}
            href={href}
            aria-current={name === open ? "page" : undefined}
            className={cn(
              "inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-md px-2 text-sm font-semibold transition-colors sm:h-10 sm:flex-none sm:px-4",
              name === open
                ? "bg-primary text-white shadow-sm hover:bg-primary hover:text-white"
                : "text-muted-foreground hover:bg-primary/10 hover:text-primary",
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            {name}
          </Link>
        ))}
      </nav>
    </div>
  )
}
