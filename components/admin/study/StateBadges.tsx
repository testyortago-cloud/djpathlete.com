// components/admin/study/StateBadges.tsx — how a topic and a gap stand, in the same words on their own lists and on the
// page of a body area.
import { DataTableBadge, type DataTableBadgeTone } from "@/components/ui/data-table"
import type { GapView } from "@/lib/study/question-view"
import type { TopicPageState, TopicView } from "@/lib/study/topic-view"

type Says = { says: string; tone: DataTableBadgeTone }

const PAGE_STATES: Record<TopicPageState, Says> = {
  ready: { says: "Page ready", tone: "success" },
  uncovered: { says: "Not covered", tone: "neutral" },
  writing: { says: "Being written", tone: "info" },
  failed: { says: "Could not be written", tone: "danger" },
  none: { says: "Not written yet", tone: "neutral" },
}

const GAP_STATES: Record<GapView["status"], Says> = {
  open: { says: "To study", tone: "info" },
  drafted: { says: "Post started", tone: "success" },
  dismissed: { says: "Dismissed", tone: "neutral" },
}

const Badge = ({ says, tone, note }: Says & { note?: string }) => (
  <DataTableBadge tone={tone} title={note}>
    {says}
  </DataTableBadge>
)

const OUT_OF_DATE = "Your courses changed since this page was made. Open it and press Make again."

export function TopicBadges({ topic: { kept, typed, page, outOfDate } }: { topic: TopicView }) {
  if (!kept) return <Badge says="Suggested" tone="info" />
  return (
    <>
      <Badge says="Kept" tone="success" />
      {typed && <Badge says="Added by you" tone="neutral" />}
      <Badge {...PAGE_STATES[page]} />
      {outOfDate && <Badge says="Out of date" tone="warning" note={OUT_OF_DATE} />}
    </>
  )
}

export const GapBadge = ({ gap }: { gap: GapView }) => <Badge {...GAP_STATES[gap.status]} />

export const timesAskedLine = ({ timesAsked, topicId }: GapView) =>
  topicId ? "From a topic's page" : timesAsked === 1 ? "Asked once" : `Asked ${timesAsked} times`
