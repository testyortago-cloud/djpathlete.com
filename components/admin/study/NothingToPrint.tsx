// components/admin/study/NothingToPrint.tsx — a print page with nothing on it: why, and the way back.
import Link from "next/link"

export function NothingToPrint({ courseId, children }: { courseId: string; children: string }) {
  return (
    <p>
      {children}{" "}
      <Link href={`/admin/study/courses/${courseId}`} className="underline underline-offset-2 hover:text-primary">
        Back to the course
      </Link>
    </p>
  )
}
