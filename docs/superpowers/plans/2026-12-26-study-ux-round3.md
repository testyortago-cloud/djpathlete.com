# Study UX, round 3: Node 26 tests, page text, topic links, close button, course fields

**Goal:** turn the local test baseline green on Node 26, and fix four low audit findings (F1, T4, X3, C4) before Darren's trial.

**Audit:** `screenshots/study-ux-review/findings.json`. Owner, 2026-12-26: "build the Node 26 test fix, F1, T4, X3 and C4".

**Run:** inline on `study-ux-round3` (from main@56e6c716), one commit per item, failing test first, then one whole-branch review by a fresh reviewer. No push or merge without a fresh yes.

## Global Constraints

- F1 is display only: stored passages, `pages.json`, search and marked words do not change.
- Item 1 fixes tests only, never product code, and must pass on Node 24 (CI, production) and Node 26 (this computer).
- X3 is a shared primitive: desktop stays as it is.
- Never change `instruction()` in `lib/study/ask.ts`, the outline prompt wording, or the 0.2 similarity threshold. Never edit the `lib/study` twins.
- Product words: short and plain; the reader is a coach. The admin is light-only.
- Each task's run names its own test files plus every test file that imports a module it changed.

### Task 1: Browser storage in tests on Node 26

**Files:** `__tests__/setup.tsx`, new `__tests__/setup-storage.test.ts`

**Cause (measured):** Node 25 and later have their own `sessionStorage` and `localStorage`. Vitest's jsdom environment leaves a global alone when Node already has it, so tests get Node's storage but jsdom's `Storage` class. `Object.getPrototypeOf(sessionStorage) === Storage.prototype` is false on 26.13 and true on 24.20. A spy on `Storage.prototype` therefore never reaches the code. Three more tests in `__tests__/lib/study/search-handover.test.ts` fail for the same reason, and `blog-new-page.test.tsx:74` passes on Node 26 without its throw ever reaching the code.

**Fix:** in the shared setup, when the file runs in jsdom, `sessionStorage` and `localStorage` are jsdom's. On Node 24 they already are, so nothing changes there.

- [ ] Write `setup-storage.test.ts`: in jsdom, a spy on `Storage.prototype.setItem` that throws is felt by a bare `sessionStorage.setItem` and `localStorage.setItem`. Run on Node 26. Expected: FAIL. On Node 24: PASS.
- [ ] Change `setup.tsx`. Expected: that file, `GapsPanel`, `SearchPanel`, `search-handover`, `blog-new-page` and every other test file that touches storage pass on both Node versions.
- [ ] Prove the throw arrives: remove the `catch` in the two handover files in turn. Expected: the tests go red on Node 26. Put it back.
- [ ] Commit.

### Task 2: F1, page text reads as sentences

**Files:** new `lib/study/page-lines.ts`, new `__tests__/lib/study/page-lines.test.ts`, `components/admin/study/SourceViewer.tsx`, its test

**Interface:** `joinPageLines(text: string): string`

**Rules, from every line break in the 8 PDFs on the dev clone:**
- A line that wrapped on the slide keeps a space at its end in the stored text. The line after it belongs to it, unless that line starts a new point, or a blank line follows a finished sentence.
- A line starting in a small letter or "(" goes on from a line that does not end a sentence, with or without that space.
- A bullet alone on its line joins the line below it.
- Anything else stays: a title has no space at its end, so it is never joined to the text under it.
- Only pages read from the PDF's own text. A page read from its picture was written by the model, whose line breaks mean something (one label per line).

- [ ] Write the unit tests from real shapes (page 3 of Serratus, a citation, a title over text, labels, two paragraphs) and a viewer test for a "text" page beside a "vision" page. Expected: FAIL.
- [ ] Write the function, use it in the viewer. Expected: PASS.
- [ ] Commit.

### Task 3: T4, topic names look like links

**Files:** `components/admin/study/TopicsPanel.tsx`, its test

- The name already underlines on hover in code; check it in the real app.
- A ">" (Lucide `ChevronRight`) ends every topic row. It opens the topic too, because an arrow that does nothing when pressed is worse than none. It is hidden from screen readers and skipped by Tab: the name is already the link they meet.

- [ ] Test: each row ends with a link to its topic holding the arrow, and a screen reader still finds one link per topic. Expected: FAIL, then PASS.
- [ ] Commit.

### Task 4: X3, a 44 px close button on phones

**Files:** `components/ui/dialog.tsx`, `components/admin/study/Points.tsx`, `components/admin/AiProgramChatDialog.tsx`, tests

- The repo already has this fix for one dialog (`CLOSE_TAP` in `Points.tsx`): an invisible 44 px area around the X below `md`. Move it into the primitive and delete the copy.
- The X stays drawn at 16 px, and its focus ring stays the same size.
- `AiProgramChatDialog` has a "New Chat" button in that corner. On a phone its header leaves room, so a press on "New Chat" does not close the chat.

- [ ] Test: any dialog's Close button carries the area, below `md` only. Expected: FAIL, then PASS.
- [ ] Commit. The real size is measured in the app (Task 6 of the run: `elementFromPoint` around the X).

### Task 5: C4, course fields look fillable

**Files:** `components/admin/study/inline-controls.tsx`, test

- **Pencil all the time** (not light boxes). It is one sign for everything he can rename: course name, where it's from, notes, module and lesson names all had a pencil that never shows on a phone. A box would fix two of the five, and would look like a form that wants a Save button when leaving the box is what saves.

- [ ] Test: the pencil has no class that hides it, empty or filled. Expected: FAIL, then PASS.
- [ ] Commit.

## After the tasks

1. The targeted run, `npx tsc --noEmit` (248 is the baseline), `git log main..HEAD` shows no attribution. No select changed.
2. One whole-branch review. Critical and Important fixed test-first; minors go to the ledger.
3. Real-app screenshots in `screenshots/study-ux-round3/`, with the write check before and after.
4. Journal, memory, then the three-option menu.

## Review Focus

- `joinPageLines` on shapes the 8 decks do not have: numbered lists, lower-case label lists, text with no spaces at line ends, odd bullet glyphs, empty text.
- Dialogs with controls of their own in the top right corner, now under a larger close area on a phone.
- The setup change on Node 24 and in files that run in the node environment.
