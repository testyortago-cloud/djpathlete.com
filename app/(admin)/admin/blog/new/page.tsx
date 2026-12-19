import { requirePermission } from "@/lib/permissions/guard"
import { BlogPostForm } from "@/components/admin/blog/BlogPostForm"
import { OutlineBlogForm } from "@/components/admin/study/OutlineBlogForm"

export const metadata = { title: "New Blog Post" }

interface Props {
  searchParams: Promise<{ prompt?: string; outline?: string }>
}

export default async function NewBlogPostPage({ searchParams }: Props) {
  const session = await requirePermission("blog")
  const { prompt, outline } = await searchParams
  const authorId = session.user!.id!

  return (
    <div>
      <h1 className="text-2xl font-semibold text-primary mb-6">New Blog Post</h1>
      {outline === "study" ? (
        <OutlineBlogForm authorId={authorId} />
      ) : (
        <BlogPostForm authorId={authorId} initialPrompt={prompt} />
      )}
    </div>
  )
}
