// scripts/gen-study-twins.mjs — writes the web side's copies of the Study writer, its rules and its checks, for "Ask your
// courses" (lib/study/ask.ts), of the sorting under the coach's own body areas, and of the order of a course's files. The originals are in functions/src/study/: change those, then run
//   node scripts/gen-study-twins.mjs
// They are copied because Next cannot load the originals: Turbopack does not find "../ai/anthropic.js", which is a .ts file.
// __tests__/lib/study/twins.test.ts fails when the two sides are not the same.
import { readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

export const TWINS = [
  "citations",
  "numbers-and-sides",
  "ask-model",
  "support-check",
  "write-cited",
  "failure-reason",
  "tag-own-areas",
  "file-order",
]

/** An original's text as its copy: other import paths, and a line at the top. */
export const toTwin = (name, original) =>
  `// GENERATED from functions/src/study/${name}.ts by scripts/gen-study-twins.mjs: do not edit, change the original.\n` +
  original
    .replaceAll('from "../ai/anthropic.js"', 'from "@/lib/ai/models"')
    .replace(/from "\.\.\/ai\/([\w-]+)\.js"/g, 'from "@/lib/ai/$1"')
    .replace(/from "\.\/([\w-]+)\.js"/g, 'from "@/lib/study/$1"')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("..", import.meta.url))
  for (const name of TWINS) {
    const original = readFileSync(`${root}functions/src/study/${name}.ts`, "utf8")
    writeFileSync(`${root}lib/study/${name}.ts`, toTwin(name, original))
    console.log(`wrote lib/study/${name}.ts`)
  }
}
