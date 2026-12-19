"use client"

// components/admin/study/OutlineBlogForm.tsx — the form for a new blog post, opened with the outline that the gap list
// kept in this tab. Without one it is the empty form.
import { useEffect, useState } from "react"
import { BlogPostForm } from "@/components/admin/blog/BlogPostForm"
import { keptOutline } from "@/lib/study/outline-handover"

export function OutlineBlogForm({ authorId }: { authorId: string }) {
  const [outline, setOutline] = useState<string>()
  // Not while drawing: the server has no outline, and the browser must start with what the server drew.
  useEffect(() => setOutline(keptOutline()), [])
  // The form only looks at its text when it starts, so it starts anew.
  return <BlogPostForm key={outline} authorId={authorId} initialPrompt={outline} />
}
