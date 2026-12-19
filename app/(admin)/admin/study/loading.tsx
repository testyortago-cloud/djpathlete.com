// app/(admin)/admin/study/loading.tsx — one for every Study page: a title, what it is about, and a card, as a list has them
// and a course too. Next shows it only for what changes right below it, so courses/[id] and topics point to it as well.
// Not bg-muted: that is the colour of the page itself.
const BAR = "animate-pulse rounded-md bg-border"

export default function StudyLoading() {
  return (
    // Higher than any page. The browser and Next look for his place while this one is there: on a lower one a reload, or the
    // way back, loses it, and a new page opens where the old one was. What there is to see stays on the screen.
    <div role="status" aria-label="Loading" className="min-h-[200000px]">
      <div className="sticky top-20 space-y-6">
        <div className="space-y-3">
          <div className={`h-8 w-40 ${BAR}`} />
          <div className={`h-4 w-72 max-w-full ${BAR}`} />
        </div>
        <div className={`h-16 w-full sm:h-12 sm:max-w-sm ${BAR}`} />
        <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
          <div className="border-b border-border bg-surface/50 px-4 py-3">
            <div className={`h-4 w-28 ${BAR}`} />
          </div>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="space-y-2 border-b border-border px-4 py-4 last:border-0">
              <div className={`h-4 w-3/5 ${BAR}`} />
              <div className={`h-3 w-2/5 ${BAR}`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
