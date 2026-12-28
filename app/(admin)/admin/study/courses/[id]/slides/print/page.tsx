// The Slides tab on paper, one slide per landscape page: "Save as PDF" opens it in a new tab.
import { NothingToPrint } from "@/components/admin/study/NothingToPrint"
import { PrintSlides } from "@/components/admin/study/PrintSlides"
import { toOverviewView } from "@/lib/study/overview-view"
import { loadForPrint, printTitle } from "@/lib/study/print-gate"
import { toSlideDeck } from "@/lib/study/slide-deck"

type Props = { params: Promise<{ id: string }> }

export const generateMetadata = ({ params }: Props) => printTitle(params, "Slides")

export default async function AdminStudySlidesPrintPage({ params }: Props) {
  const { course, output, sources } = await loadForPrint(params, "overview")
  const finished = output && toOverviewView(output, sources, course.title).finished
  const slides = finished ? toSlideDeck(finished) : []

  if (!slides.length) {
    return (
      <NothingToPrint courseId={course.id}>
        {finished
          ? "The overview has no points from your modules, so there are no slides."
          : "Make the overview first. The slides are made from it."}
      </NothingToPrint>
    )
  }
  return <PrintSlides slides={slides} />
}
