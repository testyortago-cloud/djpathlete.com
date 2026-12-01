// Joins each before/after pair in screenshots/client-mobile into ONE image, side by side.
// Reads the annotated PNGs that capture-client-mobile-charts.mjs wrote; nothing is resized.
//
// Run: node scripts/compose-client-mobile-pairs.mjs
import sharp from "sharp"

const DIR = "screenshots/client-mobile"
const PAIRS = [
  ["01", "1. Progress: Key Lifts cards"],
  ["02", "2. Snapshot: athlete profile radar"],
  ["03", "3. Performance: test history"],
  ["04", "4. Readiness history"],
  ["05", "5. Training history"],
  ["06", "6. Program page: Level card"],
]
const PAD = 40
const GAP = 40
const HEADER = 120
const INK = "#0E3F50"

for (const [n, heading] of PAIRS) {
  const sides = await Promise.all(
    ["before", "after"].map(async (p) => {
      const file = `${DIR}/${n}-${p}.png`
      const { width, height } = await sharp(file).metadata()
      if (!width || !height) throw Error(`cannot read ${file}`)
      return { file, width, height }
    }),
  )
  const [b, a] = sides
  const W = PAD + b.width + GAP + a.width + PAD
  const H = HEADER + Math.max(b.height, a.height) + PAD
  const font = `-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif`
  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#F4F5F6"/>
    <text x="${PAD}" y="62" font-family='${font}' font-size="38" font-weight="700" fill="${INK}">${heading}</text>
    <text x="${PAD}" y="100" font-family='${font}' font-size="22" fill="#4A5D66">Same screen, same account, same data on a 360px phone. Left: before the fix. Right: after.</text>
    <rect x="${PAD - 1}" y="${HEADER - 1}" width="${b.width + 2}" height="${b.height + 2}" fill="#DFE3E6"/>
    <rect x="${PAD + b.width + GAP - 1}" y="${HEADER - 1}" width="${a.width + 2}" height="${a.height + 2}" fill="#DFE3E6"/>
  </svg>`
  const out = `${DIR}/${n}-before-after.png`
  await sharp(Buffer.from(svg))
    .composite([
      { input: b.file, left: PAD, top: HEADER },
      { input: a.file, left: PAD + b.width + GAP, top: HEADER },
    ])
    .png()
    .toFile(out)
  console.log(`${out} ${W}x${H}`)
}
