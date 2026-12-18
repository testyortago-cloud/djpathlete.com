// components/admin/study/CourseTopics.tsx — on a course's page: the topics it has something to say about.
import Link from "next/link"
import { ListChecks } from "lucide-react"

export function CourseTopics({ topics }: { topics: { id: string; title: string }[] }) {
  if (!topics.length) return null
  return (
    <section aria-labelledby="course-topics" className="rounded-xl border border-border bg-white shadow-sm">
      <h2
        id="course-topics"
        className="flex items-center gap-2 border-b border-border px-6 py-4 text-base font-semibold text-primary"
      >
        <ListChecks className="size-5 text-muted-foreground" aria-hidden="true" />
        Topics in this course
      </h2>
      <ul role="list" className="flex flex-wrap gap-2 px-6 py-4 text-sm">
        {topics.map(({ id, title }) => (
          <li key={id}>
            <Link
              href={`/admin/study/topics/${id}`}
              className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 py-1 font-medium text-primary wrap-anywhere hover:bg-primary/10 md:min-h-9"
            >
              {title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
