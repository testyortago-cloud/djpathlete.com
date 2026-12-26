# Study UX, round 2: the rest of the audit before Darren's trial

**Goal:** fix the open audit findings that touch Darren's trial (X1, H1, L4, X2, C7, G1, A1, S1, T2, H2). Add a delete for questions. Add a read-only script that totals reading cost.

**Audit:** `screenshots/study-ux-review/findings.json`. Owner decisions, 2026-12-26:
- "build now all of it".
- For reading cost: "go with the script, dive in".

**Run:** inline, one commit per item, test first, then one whole-branch review by a fresh reviewer. No push or merge without a fresh yes.

## Decisions

- **H2 (read on upload).** When an upload finishes, the uploader calls the course's existing "Read files" route (`POST /api/admin/study/courses/[id]/process`) once for each course that got files. "Try again" on a row does the same.
  - Why no price box: reading never had one. It costs about $0.0001 a page (7 decks, 208 pages: $0.02).
  - The route already skips Looms with no transcript. A course of only Looms starts nothing.
  - The toast says "Study is reading them now." only when something was sent.
  - If reading fails to start, a separate error toast appears. The upload rows still say Done, and "Read files" stays on the course page as the fallback.
- **Question delete.**
  - `DELETE /api/admin/study/questions/[id]`. It is gated by `studyGate` and audited as the new action `study.question_deleted` (target `study_question`). The data layer deletes by `business_id` and `id`, and answers 404 when it finds nothing.
  - Nothing references `study_questions`, so the delete has no side effects. A gap is the same row, so deleting it removes the question from both lists.
  - Where the button is: Ask, in an opened recent question, beside "Ask again". Gaps, on the **Dismissed** tab only, beside "Put back". The "To study next" rows already carry two buttons, and Dismiss is the soft way off that list.
  - Each delete is confirmed with the existing `ConfirmDelete`.
- **S1 (search).**
  - Within each course, passages that contain every counted word of the search come first. This happens before the one-per-page rule and the five-per-course cut. Courses with such a passage come first; after that the existing order applies.
  - Each result carries `missing`: the search words it does not contain, as he typed them. The row shows "Doesn't mention: zebra".
  - **No "Picture:" label.** The stored text has no marker between a slide's words and the reader's description of a photo. A label would need a reader change and a re-read of every file.
- **X2 and T2 (badge contrast)**, in `BADGE_TONES` (`components/ui/data-table.tsx`), so every page gets them:
  - success text becomes `color-mix(in oklch, var(--success), black 15%)`: 3.99:1 now, 5.72:1 after;
  - warning text becomes `color-mix(in oklch, var(--accent), black 30%)`: 2.39:1 now, 5.58:1 after.

  Contrast is computed against each badge's own tinted background. Every page that uses these badges has a light theme. T2 also gives "Out of date" the hover text "Your courses changed since this page was made. Open it and press Make again."
- **X1.** The Study layout pads the bottom at every width (`pb-24`). Before, it stopped at `lg`, where the Messages button still sits over the last row.
- **H1.** An "Add a course" link-button sits above the course list on the Study page and points to `#add-a-course`. It is a plain same-page anchor, so no route change.
- **L4.** `FILE_NAME` wraps at every width; it no longer truncates on a computer.
- **A1.** A recent question shows whole on a phone (`md:line-clamp-2`).
- **G1.** The Gaps "Status" column goes from both tabs. Every row on a tab has the same status, except "Post started", which now shows as a badge under the question.
- **C7.**
  - One file: "This deletes the course and its file."
  - More files: "…and all N files in it."
  - No files: unchanged.
- **Reading cost script.**
  - `npx tsx scripts/study-reading-cost.ts [.env.local|.env.prod]` is read-only. It lists courses and files, reads each file's `pages.json` (`costUsd` + `indexCostUsd`), and prints a total per file, per course and overall.
  - It counts only each file's latest reading: a re-read rewrites `pages.json`, and a failed attempt keeps no figure.
  - The totalling is a pure helper in `scripts/lib/study-reading-cost.ts`, with a test.
- **Checklist** (`docs/handoff/2026-12-22-study-trial-checklist.md`, untracked): add reading on upload, the "Add a course" button, and question delete. Correct the "every button shows the price" line.

## Constraints

- Never change `instruction()` in `lib/study/ask.ts`, the outline prompt wording, or the 0.2 similarity threshold.
- Never edit the twin copies.
- No new `SINGLETON_BUSINESS_ID`, and every reader filters by business.
- Product words: short and plain; the reader is a coach.
- Tests are targeted by file. Each task's run also names every test file that imports a module it changed.
- Never write to production. Never press Generate, Save or Publish in the blog writer.
