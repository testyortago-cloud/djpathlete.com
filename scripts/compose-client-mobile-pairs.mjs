// Joins each before/after pair in screenshots/client-mobile into ONE image, side by side.
// Reads the annotated PNGs that capture-client-mobile-charts.mjs wrote; nothing is resized.
//
// Run: node scripts/compose-client-mobile-pairs.mjs
import { sideBySide } from "./_annotate-lib.mjs"

const DIR = "screenshots/client-mobile"
const PAIRS = [
  ["01", "1. Progress: Key Lifts cards"],
  ["02", "2. Snapshot: athlete profile radar"],
  ["03", "3. Performance: test history"],
  ["04", "4. Readiness history"],
  ["05", "5. Training history"],
  ["06", "6. Program page: Level card"],
]
for (const [n, heading] of PAIRS) {
  const out = `${DIR}/${n}-before-after.png`
  const { width, height } = await sideBySide(`${DIR}/${n}-before.png`, `${DIR}/${n}-after.png`, out, {
    heading,
    subtitle: "Same screen, same account, same data on a 360px phone. Left: before the fix. Right: after.",
  })
  console.log(`${out} ${width}x${height}`)
}
