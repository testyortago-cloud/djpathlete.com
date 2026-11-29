import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { canAccessAdminPath } from "@/lib/permissions/guard"
import { canViewClient } from "@/lib/permissions/client-scope"
import { getLatestAssignmentProgram } from "@/lib/db/assignments"

/** The program a new AI program for this client will follow on from, for the AI Generate dialog. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id || !(await canAccessAdminPath(session.user, request))) {
    return NextResponse.json({ error: "Unauthorized. Admin access required." }, { status: 403 })
  }
  try {
    const { id } = await params
    // Staff reach only clients assigned to them; without this a teammate
    // holding `clients` could edit or delete ANY user, the owner included.
    if (!(await canViewClient(session.user, id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }
    return NextResponse.json({ program: await getLatestAssignmentProgram(id) })
  } catch (error) {
    console.error("[previous-program GET]", error instanceof Error ? error.message : error)
    return NextResponse.json({ error: "Could not read the client's programs." }, { status: 500 })
  }
}
