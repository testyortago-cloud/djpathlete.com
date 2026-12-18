// components/admin/study/write-up-words.ts — words a write-up has both on its tab and on paper.

/** Every section's name on the page, by its key. */
export const HEADINGS: Record<string, string> = {
  key_ideas: "Key ideas",
  teaching: "What it teaches",
  tests_and_exercises: "Tests and exercises",
  rules_of_thumb: "Rules of thumb",
}

/** For one or more files. */
export const unreadNote = (files: number) =>
  `${files} ${files === 1 ? "file was" : "files were"} not read yet when this was made.`
