// functions/src/study/read-image.ts — the vision model reads a picture (an image file, or a PDF page with no text
// layer). OpenRouter only: no Anthropic fallback, which would hide an empty balance behind a second provider.
import sharp from "sharp"
import { MODEL_HAIKU } from "../ai/anthropic.js"
import { toOpenRouterModel } from "../ai/openrouter.js"
import { askStudyModel, HAIKU_PRICE, SHORT_TRY_MS } from "./ask-model.js"
import { StudyReadError } from "./failure-reason.js"
import type { StudyReader } from "./process-file.js"
import {
  clearStudyPages,
  countWords,
  savePageImage,
  savePagesJson,
  sourcePath,
  studyBucket,
  studyFileDir,
} from "./output.js"

const PROMPT = `Read this picture from a course.
First transcribe all visible text, in reading order.
Then describe any diagram, chart or photo in plain sentences: what it shows and how the parts relate.
Only describe what is there. Do not invent content.
Return plain text only, with no markdown and no preamble.`

export const SNAPSHOT_WIDTH = 1280

/** Shown when a picture's transcription is cut off even with the larger budget. */
export const TOO_DENSE = "A page has too much on it to read from its picture. Split the file and upload the parts."
/** First budget, then one retry at the larger one when the answer was cut off (finish_reason "length"). */
const MAX_TOKENS = [3000, 8000]

export async function readPictureWithVision(
  picture: Buffer,
  mime: string,
): Promise<{ text: string; costUsd: number; model: string }> {
  const model = toOpenRouterModel(MODEL_HAIKU)
  let costUsd = 0
  for (const max_tokens of MAX_TOKENS) {
    const body = {
      model,
      max_tokens,
      // Without this Haiku spends its budget on hidden reasoning and the answer is cut off (P0.1 spike).
      reasoning: { enabled: false },
      messages: [
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: `data:${mime};base64,${picture.toString("base64")}` } },
            { type: "text", text: PROMPT },
          ],
        },
      ],
    }
    // Through the guarded call: bounded tries and waits, a limit on each try, and a failure sent inside a 200 (an
    // empty balance, an outage) thrown with its code, so the file says why instead of "not enough text".
    const answer = await askStudyModel(body, HAIKU_PRICE, undefined, SHORT_TRY_MS, true)
    costUsd += answer.costUsd
    // A cut-off answer is never kept as if complete: search would silently miss its tail.
    if (!answer.cutOff) return { text: answer.content.trim(), costUsd, model }
    console.warn(`[study] vision answer cut off at ${max_tokens} tokens`)
  }
  throw new StudyReadError(TOO_DENSE)
}

/** An image file is its own one-page snapshot. */
export const readImage: StudyReader = async ({ file }) => {
  const dir = studyFileDir(file)
  const [original] = await studyBucket().file(sourcePath(file)).download()
  // .rotate() applies the camera's orientation, so a phone photo is upright in the viewer and for the model.
  const upright = sharp(original).rotate()
  const snapshot = await upright
    .clone()
    .resize({ width: SNAPSHOT_WIDTH, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer()
  // The model gets a JPEG no bigger than it reads anyway (1568 px), whatever came in (HEIC, a 12 MB photo).
  const forModel = await upright
    .clone()
    .resize({ width: 1568, height: 1568, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer()

  await clearStudyPages(dir)
  const image = await savePageImage(dir, 1, snapshot)
  const read = await readPictureWithVision(forModel, "image/jpeg")
  await savePagesJson(dir, {
    version: 1,
    fileId: file.id,
    kind: "image",
    pages: [{ n: 1, text: read.text, image, readBy: "vision" }],
    costUsd: read.costUsd,
    model: read.model,
  })
  return { words: countWords(read.text), pageCount: 1 }
}
