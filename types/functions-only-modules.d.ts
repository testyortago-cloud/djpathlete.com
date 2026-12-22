// Packages that only functions/ installs. Root tests and local scripts import functions/src/study code that uses
// them, so the root type check reaches these imports. Vercel's build has no functions/node_modules, and Next's type
// check fails on any error outside a test file: on 2026-12-22 the Study release failed to deploy on exactly these two.
//
// These declarations win over the real packages in the root type check, here and on Vercel alike, so they name only
// what functions/src/study uses, loosely. The functions' own type check (cd functions && npx tsc --noEmit) does not
// see this file and still checks that code against the real types. A new member used from either package, or a new
// functions-only package reached the same way, needs a line here; to find one, type-check the root with
// functions/node_modules moved aside and read the errors outside test files.

declare module "mupdf" {
  export type Document = any // eslint-disable-line @typescript-eslint/no-explicit-any
  export const Document: any // eslint-disable-line @typescript-eslint/no-explicit-any
  export const Matrix: any // eslint-disable-line @typescript-eslint/no-explicit-any
  export const ColorSpace: any // eslint-disable-line @typescript-eslint/no-explicit-any
}

declare module "ffmpeg-static" {
  const ffmpegPath: string | null
  export default ffmpegPath
}
