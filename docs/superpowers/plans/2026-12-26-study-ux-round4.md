# Study UX, round 4: word pairs, two close buttons, four low findings, label lists, one test

**Goal:** clear the open small items before Darren's trial notes come in. Owner, 2026-12-26: "do all the optional first".

**Audit:** `screenshots/study-ux-review/findings.json`.

**Run:** inline on `study-ux-round4` (from main@f766add0), one commit per item, failing test first, then one whole-branch review by a fresh reviewer. No push or merge without a fresh yes.

## Global Constraints

- Ask and the blog outline keep the lookup they were tested with: word forms are sent to the database from the search route only, and the embedding gets his words as typed.
- E is display only: stored text, search and the AI keep the original words. Pages read from a picture stay as they are.
- Never change `instruction()` in `lib/study/ask.ts`, the outline prompt wording, or the 0.2 threshold. Never edit the `lib/study` twins.
- Product words: short and plain; the reader is a coach. The admin is light-only.
- Each run names its own test files plus every test file that imports a module it changed.

## Tasks

**A. Word pairs in search** (`lib/study/search.ts`, search route). One table of families, each with all its forms: scapula, humerus/humeral, ulna/ulnar, labrum/labral, thorax/thoracic, spine/spinal, radius/radial. The marks, "Doesn't mention" and the half-of-his-words rule read it, and `withBothForms` sends the database every form. Plurals too (humeri, radii, labra, spines): the database keeps those apart as well. "Spine" stops matching "spin" and "spinning", which it did by accident.

**B. Admin search box** (`components/ui/command.tsx`). The box ends before the X, at every width: on a computer long words ran under the X too.

**C. Side panels** (`components/ui/sheet.tsx`). The same 44 px press area as dialogs, on phones. One shared constant in `dialog.tsx`. Three users, one of them the public menu: measure each.

**D. Audit findings.**
- **T3:** "Courses" names the courses that cover a topic: those it was found in and those its page draws on. A page that found nothing: "No course covers it yet". A typed topic with no page yet: nobody has looked, so it must not say that no course covers it. "Added by you" becomes a badge by the name.
- **C5:** with no modules the list is called "Files". "Add module" waits for a second file. "Move to…" waits for a module: until then its only choice is where the file already is.
- **C6:** on a course he has already said it for (`terms_ok_at`, what the server checks), the box is not asked again. The date of his answer is not written over.
- **H3:** "4 questions to study" on a body area's card.
- **C3:** check in the real app only.

**E. Lists of labels** (`lib/study/page-lines.ts`). Two or more lines in a row that start small, each of at most 3 words, with nothing that hangs over a line end (a small word, a comma, a dash) and no full stop, are labels and stay apart. Measured first: the 155 different text pages on the dev clone must come out the same.

**F. The storage test that cannot fail** (`__tests__/setup-storage.test.ts`). `window` is the test's own global there, so it compared a thing with itself. Compare with jsdom's window, which also catches one storage standing in for the other.

## Review Focus

- A family word inside other words, and the effect on the half-of-his-words rule.
- E on shapes the decks do not have: paragraphs with no space at line ends, narrow boxes, tables.
- C on the public menu and the athlete's side panels.
- C6: a course with no answer yet must still ask.
