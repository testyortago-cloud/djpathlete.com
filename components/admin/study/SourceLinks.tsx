// components/admin/study/SourceLinks.tsx — where a point came from: a link to each file, at its page or moment. A
// source that is gone is words only.
import Link from "next/link"
import type { OverviewSource } from "@/lib/study/overview-view"

export function SourceLinks({ sources }: { sources: OverviewSource[] }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-xs md:gap-y-1 text-muted-foreground">
      {sources.map((src) =>
        src.href ? (
          // On a phone the link is at least 44px tall, to tap.
          <Link
            key={src.label + src.href}
            href={src.href}
            className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-primary md:inline md:min-h-0"
          >
            {src.label}
          </Link>
        ) : (
          <span key={src.label}>{src.label}</span>
        ),
      )}
    </p>
  )
}
