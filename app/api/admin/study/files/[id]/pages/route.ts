// app/api/admin/study/files/[id]/pages/route.ts — a read file's pages (text and signed page pictures) or sections.
import { NextResponse } from "next/server"
import { z } from "zod"
import { getStudyFile } from "@/lib/db/study-files"
import { loadStudyFilePages } from "@/lib/study/file-pages"
import { notFound, studyGate } from "@/lib/study/route-guard"

type Ctx = { params: Promise<Record<string, string>> }

export async function GET(request: Request, ctx: Ctx) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  // A malformed id names no file; without this Postgres answers a uuid cast error (a 500).
  if (!z.guid().safeParse(id).success) return notFound()
  const file = await getStudyFile(gate.businessId, id)
  if (!file) return notFound()
  const pages = await loadStudyFilePages(file)
  if (!pages) return NextResponse.json({ error: "This file hasn't been read yet." }, { status: 409 })
  return NextResponse.json(pages)
}
