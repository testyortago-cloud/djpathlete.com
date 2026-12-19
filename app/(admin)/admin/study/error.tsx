"use client"

import type { ComponentProps } from "react"
import AdminError from "@/app/(admin)/admin/error"

export default function StudyError(props: Pick<ComponentProps<typeof AdminError>, "error" | "reset">) {
  return (
    <AdminError
      {...props}
      title="This page could not be opened"
      description="Press Try again. If it still does not open, try again in a few minutes, or send the reference below to support."
      homeHref="/admin/study"
      homeLabel="Back to Study"
    />
  )
}
