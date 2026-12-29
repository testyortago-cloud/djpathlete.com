// app/api/admin/study/files/loom-title/route.ts — the title of a Loom he has pasted, so that the page can show which
// video it is before anything is added. Saves nothing. POST, so that the link is not in an address.
import { NextResponse } from "next/server"
import { z } from "zod"
import { loomVideoTitle } from "@/lib/study/loom-title"
import { parseBody, studyGate } from "@/lib/study/route-guard"
import { loomLinkSchema } from "@/lib/validators/study"

const schema = z.object({ source_url: loomLinkSchema })

export async function POST(request: Request) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const body = await parseBody(request, schema)
  if (body instanceof Response) return body
  return NextResponse.json({ title: await loomVideoTitle(body.data.source_url) })
}
