// components/admin/study/SourceLinks.tsx — where a point came from: a link to each file, at its page or moment. A
// source that is gone is words only.
import Link from "next/link"
import type { OverviewSource } from "@/lib/study/overview-view"

export function SourceLinks({ sources }: { sources: OverviewSource[] }) {
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {sources.map((src) =>
        src.href ? (
          <Link key={src.label + src.href} href={src.href} className="underline underline-offset-2 hover:text-primary">
            {src.label}
          </Link>
        ) : (
          <span key={src.label}>{src.label}</span>
        ),
      )}
    </p>
  )
}
