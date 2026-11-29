import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { getProgress, getProgressByAssignment } from "@/lib/db/progress"
import { canAccessAdminPath } from "@/lib/permissions/guard"
import { canViewClient } from "@/lib/permissions/client-scope"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    if (!session?.user?.id || !(await canAccessAdminPath(session.user))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 })
    }

    const { id: userId } = await params
    // Staff reach only clients assigned to them; without this a teammate
    // holding `clients` could edit or delete ANY user, the owner included.
    if (!(await canViewClient(session.user, userId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }
    const { searchParams } = new URL(request.url)
    const assignmentId = searchParams.get("assignment_id")

    const data = assignmentId ? await getProgressByAssignment(userId, assignmentId) : await getProgress(userId)

    return NextResponse.json({ data })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to fetch progress"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
