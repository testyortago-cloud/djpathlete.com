// GENERATED from functions/src/study/file-order.ts by scripts/gen-study-twins.mjs: do not edit, change the original.
// functions/src/study/file-order.ts — the order of a course's files, on the page and for the writer: by name, as a person
// counts, so "Lesson 2" comes before "Lesson 10". Not by upload time: files are uploaded side by side, and a small one
// is done before a big one that was first.
const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" })

/** For sort(). The id decides between two files with one name, so that the order never changes by itself. */
export const byFileName = (a: { id: string; original_name: string }, b: { id: string; original_name: string }) =>
  names.compare(a.original_name, b.original_name) || (a.id < b.id ? -1 : 1)
