// app/api/admin/study/courses/[id]/audio/route.ts — the course's mp3, to play or (with ?download=1) to keep. A lasting
// address that redirects to a signed one in Storage, which answers the ranges a player asks for when it jumps.
import { NextResponse } from "next/server"
import { z } from "zod"
import { getStudyCourse } from "@/lib/db/study-courses"
import { getStudyOutput } from "@/lib/db/study-outputs"
import { getAdminStorage } from "@/lib/firebase-admin"
import { MADE_AGAIN } from "@/lib/study/audio-view"
import { PLAY_URL_MS } from "@/lib/study/file-pages"
import { notFound, studyGate } from "@/lib/study/route-guard"

/** "Shoulder: part 1/2" is "Shoulder part 1 2.mp3": no character a phone or computer refuses in a name. */
const fileName = (title: string) =>
  `${
    title
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
      .replace(/\s+/g, " ")
      .replace(/^[ .]+|[ .]+$/g, "")
      .slice(0, 120) || "Course"
  }.mp3`

/** Both forms: the plain one for old browsers, the exact one for the rest. */
const attachment = (name: string) => {
  const exact = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_").replace(/%/g, "_")}"; filename*=UTF-8''${exact}`
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  if (!z.guid().safeParse(id).success) return notFound()
  const course = await getStudyCourse(gate.businessId, id)
  if (!course) return notFound()
  const output = await getStudyOutput(gate.businessId, id, "audio")
  const path = output?.content?.audio_path
  // The path is data, not proof: only this course's own folder is ever signed.
  if (!path?.startsWith(`study/${gate.businessId}/${id}/audio/`)) return notFound()

  const query = new URL(request.url).searchParams
  // A page opened before the audio was made again has the old chapters and words, so it is not given the new sound.
  if (query.get("made") !== output!.generated_at) return NextResponse.json({ error: MADE_AGAIN }, { status: 409 })
  const [url] = await getAdminStorage()
    .bucket()
    .file(path)
    .getSignedUrl({
      version: "v4",
      action: "read",
      expires: Date.now() + PLAY_URL_MS,
      ...(query.has("download") ? { responseDisposition: attachment(fileName(course.title)) } : {}),
    })
  // Never kept: asking again is how the player gets a fresh address when one has run out.
  return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "private, no-store" } })
}
