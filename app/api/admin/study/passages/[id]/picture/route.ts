// app/api/admin/study/passages/[id]/picture/route.ts — the picture beside a point: the slide, the photo or the video
// moment it came from. A lasting address that redirects to a short-lived one, so the course page can refresh every 5 s
// without loading its pictures again, and a tab left open for hours still shows them.
import { NextResponse } from "next/server"
import { z } from "zod"
import { getStudyPicturePath } from "@/lib/db/study-chunks"
import { getAdminStorage } from "@/lib/firebase-admin"
import { SIGNED_URL_MS } from "@/lib/study/file-pages"
import { notFound, studyGate } from "@/lib/study/route-guard"
import { createServiceRoleClient } from "@/lib/supabase"

/** The browser keeps the redirect 10 minutes less than the address it points to works. */
const KEEP_SECONDS = SIGNED_URL_MS / 1000 - 10 * 60

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  if (!z.guid().safeParse(id).success) return notFound()
  const path = await getStudyPicturePath(createServiceRoleClient(), gate.businessId, id)
  // The path is data, not proof: only this business's own folder is ever signed.
  if (!path?.startsWith(`study/${gate.businessId}/`)) return notFound()

  const [url] = await getAdminStorage()
    .bucket()
    .file(path)
    .getSignedUrl({ version: "v4", action: "read", expires: Date.now() + SIGNED_URL_MS })
  return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": `private, max-age=${KEEP_SECONDS}` } })
}
