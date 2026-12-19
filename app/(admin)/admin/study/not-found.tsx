import { ErrorState } from "@/components/shared/ErrorState"

export default function StudyNotFound() {
  return (
    <div className="p-6">
      <ErrorState
        variant="not-found"
        title="This is not here any more"
        description="It was deleted, or the link is an old one. All that you have is in Study."
        homeHref="/admin/study"
        homeLabel="Back to Study"
        fullPage={false}
      />
    </div>
  )
}
