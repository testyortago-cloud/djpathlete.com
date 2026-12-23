# Study UX fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix six Study screens that mislead Darren in his trial: Loom status and file page (L1, L2), the files' place on a course page (C1), body area buttons (C2), the transcript box title (L3), and the topic badge for an empty page (T1).

**Architecture:** Wording and state changes in pure helpers (`lib/study/course-status.ts`, `lib/study/topic-view.ts`) drive the badges. The transcript box moves to its own component so the course page and the file page share it. The course page's file list and uploader move into a fifth tab of `CourseOverview`, kept mounted so an upload survives a tab switch.

**Tech Stack:** Next.js 16 App Router, React 19, Radix Tabs (shadcn), Tailwind v4, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-23-study-ux-fixes-design.md`

## Global Constraints

- Words on screen, exactly: "Needs a transcript", "Needs transcripts", "Study reads a Loom from its transcript.", "Paste the transcript of: <Loom name>", "Open in Loom", "Files", "Found in its files", "Study found these in its files. Press another area to add it.", "Not covered".
- Tones: "Needs a transcript" / "Needs transcripts" = `warning`; "Not covered" = `neutral`.
- Tab switch: open tab dark (`bg-primary text-white`), icon on every tab; reuse `SWITCH`/`TAB` in `CourseOverview.tsx`.
- Never edit `lib/study` files that are twins of `functions/src/study` (check the header comment; `node scripts/gen-study-twins.mjs` makes them). None below is a twin; `isWaitingToBeRead` must not change.
- No migration, route or table. No push.
- Tests: name files directly, e.g. `npx vitest run __tests__/lib/study/course-status.test.ts`. Never a folder, never the full suite.
- A test that something is kept out has a fake that tries to put it in.
- No Claude attribution in commits.

## Review Focus

1. Switching from Files to Overview while an upload runs must not stop it → Task 5 asserts the Files panel stays in the DOM when another tab is open.
2. An area page's link `/admin/study/courses/<id>#module-<id>` must open Files and go to that module → Task 5 test.
3. A course with a Loom needing a transcript AND a failed file reads "Needs a look", not "Needs transcripts" → Task 1 test.
4. A Loom that is ready or failed is not "Needs a transcript" → Task 1 test.
5. A topic page being rewritten after an empty one reads "Being written", not "Not covered" → Task 3 test.

---

### Task 1: Status words for Looms with no transcript (L2)

**Files:**
- Modify: `lib/study/course-status.ts` (`courseStatus`, new `fileNeedsHim`)
- Modify: `lib/db/study-files.ts:33-36,99` (`StudyFileSummary` gains `kind`; select adds `kind`)
- Modify: `lib/study/areas.ts:89` (files type picks `kind`)
- Modify: `app/(admin)/admin/study/page.tsx:61` (map value type gains `kind`)
- Modify: `components/admin/study/CourseStructure.tsx:69-78,402-404` (row badge)
- Test: `__tests__/lib/study/course-status.test.ts`, `__tests__/components/admin/study/CourseStructure.test.tsx`, fixtures in `__tests__/lib/study/areas.test.ts` that call `toAreas`

**Interfaces:**
- Produces: `courseStatus(files: { status: StudyFileStatus; kind: StudyFileKind; created_at?: string }[], now?: number): CourseStatus`
- Produces: `fileNeedsHim(f: { status: StudyFileStatus; upload_stopped: boolean }): boolean` — true when `upload_stopped`, or status is `failed`, `unreadable` or `uploaded`. (Task 5 uses it.)
- Produces: `StudyFileSummary` includes `kind`. (`StudyFileKind` is exported from `lib/validators/study.ts`; `StudyFileStatus` from `lib/db/study-files.ts`.)

- [ ] **Step 1: Write the failing tests** in `course-status.test.ts`:
  - `"reads Needs transcripts when the only unread files are Looms with no transcript"`: files `[ready pdf, uploaded loom, uploaded loom]` → `{ label: "Needs transcripts", tone: "warning" }`.
  - `"reads Needs a transcript for one such Loom"`: `[ready pdf, uploaded loom]` → `{ label: "Needs a transcript", tone: "warning" }`.
  - `"stays Waiting to be read when an unread file is not a Loom"`: `[uploaded pdf, uploaded loom]` → `"Waiting to be read"`.
  - `"Needs a look wins over a Loom with no transcript"`: `[failed pdf, uploaded loom]` → `"Needs a look"`.
  - `"Reading… wins over a Loom with no transcript"`: `[processing pdf, uploaded loom]` → `"Reading…"`.
  - `"fileNeedsHim"`: true for uploaded, failed, unreadable, stopped; false for ready, processing, live uploading.
  - Existing cases gain `kind: "pdf"`.
- [ ] **Step 2: Write the failing row tests** in `CourseStructure.test.tsx`:
  - `"a Loom with no transcript reads Needs a transcript"`: an `uploaded` loom row shows "Needs a transcript" and not "Waiting to be read".
  - `"an unread PDF still reads Waiting to be read"`.
  - `"a ready or failed Loom keeps Ready / Failed"`.
- [ ] **Step 3: Run them, expect FAIL**
  Run: `npx vitest run __tests__/lib/study/course-status.test.ts __tests__/components/admin/study/CourseStructure.test.tsx`
- [ ] **Step 4: Implement.** In `courseStatus`, after the `processing` check: if every non-ready file is `kind === "loom" && status === "uploaded"`, return `"Needs a transcript"` (count 1) or `"Needs transcripts"`, tone `warning`. Add `kind` to `StudyFileSummary` and its select. In `FileRow`, a loom with status `uploaded` (and not stopped) uses `{ label: "Needs a transcript", tone: "warning" }`. Add `kind` to the fixtures in `areas.test.ts` where TypeScript or a status assertion needs it.
- [ ] **Step 5: Run the tests, expect PASS**
  Run: `npx vitest run __tests__/lib/study/course-status.test.ts __tests__/components/admin/study/CourseStructure.test.tsx __tests__/lib/study/areas.test.ts`
- [ ] **Step 6: Check the changed select against the live schema**
  Run: `npm run test:integration:selects` — Expected: all pass, no new KNOWN_REFUSED.
- [ ] **Step 7: Commit** `fix(study): a Loom with no transcript says it needs one`

### Task 2: One transcript box, named, also on the file page (L3, L1)

**Files:**
- Create: `components/admin/study/PasteTranscript.tsx` (moved from `CourseStructure.tsx:509-570`)
- Modify: `components/admin/study/CourseStructure.tsx` (import it; pass `sourceUrl`)
- Modify: `components/admin/study/SourceViewer.tsx:33-47,123-127`
- Modify: `app/(admin)/admin/study/courses/[id]/files/[fileId]/page.tsx:31-37`
- Test: `__tests__/components/admin/study/CourseStructure.test.tsx`, `__tests__/components/admin/study/SourceViewer.test.tsx`

**Interfaces:**
- Produces: `PasteTranscript({ label, name, sourceUrl, onSave }: { label: string; name: string; sourceUrl: string | null; onSave: (text: string) => Promise<void> })`
- Produces: `SourceViewer` gains prop `file: { id: string; kind: StudyFileKind; status: StudyFileStatus; source_url: string | null }`.

- [ ] **Step 1: Write the failing tests**
  - CourseStructure: `"the transcript box names its Loom"`: open "Paste the transcript" on loom "Myth of Balancing Pushes and Pulls" → dialog title is `Paste the transcript of: Myth of Balancing Pushes and Pulls`; the dialog has a link "Open in Loom" whose `href` is the loom's `source_url`.
  - SourceViewer `"a Loom with no transcript offers the paste box, not Read files"`: `data: null`, file `{ kind: "loom", status: "uploaded", source_url }` → shows "Study reads a Loom from its transcript.", a "Paste the transcript" button and "Open in Loom"; `queryByText(/Read files/)` is null.
  - SourceViewer `"saving the transcript sends it and refreshes"`: fake `studyApi` (or `fetch`) records `PUT /api/admin/study/files/<id>/transcript` with `{ text }`; `router.refresh` called.
  - SourceViewer `"a PDF not read yet keeps the Read files sentence"`: `{ kind: "pdf", status: "uploaded" }` → today's sentence.
  - SourceViewer `"a file being read says so"`: `{ status: "processing" }` → "Study is reading this file." and no "Read files".
- [ ] **Step 2: Run, expect FAIL**
  Run: `npx vitest run __tests__/components/admin/study/CourseStructure.test.tsx __tests__/components/admin/study/SourceViewer.test.tsx`
- [ ] **Step 3: Implement.** Move `PasteTranscript` to its own file; title `` `Paste the transcript of: ${name}` ``; "Open in Loom" link (new tab, `rel="noopener noreferrer"`) under the description when `sourceUrl`. In `SourceViewer`, when `!data`: Loom `uploaded` → the sentence, "Open in Loom", and `PasteTranscript` whose `onSave` PUTs `${STUDY_API}/files/${file.id}/transcript` then `router.refresh()`; `processing` → "Study is reading this file." with `useRefreshWhile(true)` (from `WriteUpPanel`); otherwise today's sentence. The file page passes `file`.
  Ruling: the "processing" sentence is not in the spec; without it a Loom just saved would show "press Read files" again, which is L1's own bug.
- [ ] **Step 4: Run, expect PASS** (same command)
- [ ] **Step 5: Commit** `fix(study): a Loom's page offers the transcript box, which names its Loom`

### Task 3: "Not covered" for a topic page that found nothing (T1)

**Files:**
- Modify: `lib/study/topic-view.ts:8,32-36`
- Modify: `components/admin/study/StateBadges.tsx:9-14`
- Test: `__tests__/lib/study/topic-view.test.ts`, `__tests__/components/admin/study/TopicsPanel.test.tsx`

**Interfaces:**
- Produces: `TopicPageState = "ready" | "uncovered" | "writing" | "failed" | "none"`

- [ ] **Step 1: Write the failing tests**
  - topic-view `"a page that found nothing is uncovered"`: page with `content.covered === false` → `page: "uncovered"`.
  - topic-view `"a covered page is ready"`: `covered: true` → `"ready"`.
  - topic-view `"a page being rewritten is writing, even after an empty one"`: status `generating`, content `covered: false` → `"writing"`.
  - TopicsPanel `"an uncovered topic reads Not covered"`: shows "Not covered" and no "Page ready" in that row.
- [ ] **Step 2: Run, expect FAIL**
  Run: `npx vitest run __tests__/lib/study/topic-view.test.ts __tests__/components/admin/study/TopicsPanel.test.tsx`
- [ ] **Step 3: Implement.** `pageState`: writing first (as now), then `content?.covered === false` → `"uncovered"`, then ready/failed. `PAGE_STATES.uncovered = { says: "Not covered", tone: "neutral" }`.
- [ ] **Step 4: Run, expect PASS** (same command)
- [ ] **Step 5: Commit** `fix(study): a topic page that found nothing says Not covered`

### Task 4: Body area buttons show where a course is (C2)

**Files:**
- Modify: `components/admin/study/CourseHeader.tsx:151-182`
- Test: Create `__tests__/components/admin/study/CourseHeader.test.tsx`

**Interfaces:**
- Consumes: existing props `course`, `foundIn`.

- [ ] **Step 1: Write the failing tests** (mock `next/navigation` and `studyApi` as the other component tests do)
  - `"a found area is pressed with a tick"`: `foundIn: ["shoulder"]`, `body_areas: []` → button "Shoulder" has `aria-pressed="true"` and a tick icon; "Knee" has `aria-pressed="false"`.
  - `"an area he added is pressed"`: `body_areas: ["knee"]` → "Knee" `aria-pressed="true"`.
  - `"pressing a found area sends nothing"`: click "Shoulder" (found) → the `studyApi` fake was not called; its `title` is "Found in its files".
  - `"pressing another area adds it"`: click "Knee" → PATCH with `{ body_areas: ["knee"] }`.
  - `"the sentence"`: with `foundIn` non-empty → "Study found these in its files. Press another area to add it."; with `foundIn: []` → not shown.
- [ ] **Step 2: Run, expect FAIL**
  Run: `npx vitest run __tests__/components/admin/study/CourseHeader.test.tsx`
- [ ] **Step 3: Implement.** `under = areas.includes(code) || foundIn.includes(code)` drives the filled style, `aria-pressed` and a `Check` icon (Lucide, `size-3`). A found area: `aria-disabled="true"`, `title="Found in its files"`, click does nothing. Replace the sentence.
- [ ] **Step 4: Run, expect PASS** (same command)
- [ ] **Step 5: Commit** `fix(study): body area buttons show which areas a course is under`

### Task 5: Files tab on the course page (C1)

**Files:**
- Modify: `components/admin/study/CourseOverview.tsx` (new props, fifth tab)
- Modify: `app/(admin)/admin/study/courses/[id]/page.tsx` (pass the file list and "Add files" box into the tab)
- Test: `__tests__/components/admin/study/CourseOverview.test.tsx`

**Interfaces:**
- Consumes: `fileNeedsHim` (Task 1), `toStudyFileView`.
- Produces: `CourseOverview` gains props `files: ReactNode`, `fileCount: number`, `filesNeedHim: boolean`.

- [ ] **Step 1: Write the failing tests**
  - `"has a Files tab with the file count"`: `fileCount: 24` → a tab named like `/Files\s*24/`.
  - `"opens on Files when a file needs him"`: `filesNeedHim: true` → Files tab `aria-selected="true"`, its content visible.
  - `"opens on Overview otherwise"`: `filesNeedHim: false` → Overview selected.
  - `"keeps the files mounted on another tab"`: `files` renders `<div data-testid="files" />`; with Overview open, `getByTestId("files")` is in the document (hidden).
  - `"a #module- address opens Files and goes to the module"`: set `window.location.hash = "#module-m1"`, `files` renders `<div id="module-m1" />`, stub `Element.prototype.scrollIntoView` → Files selected, and `scrollIntoView` called on `#module-m1`.
- [ ] **Step 2: Run, expect FAIL**
  Run: `npx vitest run __tests__/components/admin/study/CourseOverview.test.tsx`
- [ ] **Step 3: Implement.**
  - Fifth trigger `{ value: "files", name: "Files", icon: FolderOpen }` with a `DataTableBadge` count, as the Gaps tab in `StudySwitch.tsx:53` does.
  - `useState(filesNeedHim ? "files" : "overview")`.
  - Files `TabsContent` has `forceMount` and is hidden when not selected (`data-[state=inactive]:hidden`), so uploads and the 5 s refresh carry on.
  - Module jump: a `useLayoutEffect` reads `location.hash`; on `#module-<id>` it keeps the id and selects Files. A `useEffect` on `tab` scrolls the kept id into view once Files is open. (`GoToPlace` runs later and strips the hash; it cannot do the jump itself because the module is hidden at that moment.)
  - On a phone the switch is 2 columns; with 5 tabs keep it readable (3 columns or the 5th spanning both is the builder's call).
  - Course page: compute `views = files.map(toStudyFileView)`; pass `files={<>CourseStructure… + the "Add files" box</>}`, `fileCount={files.length}`, `filesNeedHim={views.some(fileNeedsHim)}`. Remove both from the bottom of the page.
- [ ] **Step 4: Run, expect PASS**
  Run: `npx vitest run __tests__/components/admin/study/CourseOverview.test.tsx __tests__/components/admin/study/CourseStructure.test.tsx`
- [ ] **Step 5: Commit** `fix(study): a course's files have their own tab`

### Task 6: Prove it in the real app

**Files:**
- Create: `screenshots/study-ux-fixes/` (capture script + annotated PNGs; gitignored folder)

- [ ] **Step 1:** `npx tsc --noEmit -p . 2>&1 | grep -E "components/admin/study|lib/study|app/\(admin\)/admin/study|lib/db/study-files"` — Expected: no lines (baseline 222 errors, none in Study).
- [ ] **Step 2:** Start `npm run dev` (port 3050). Using `screenshots/study-ux-review/states/*.json` and blocking Google hosts, capture at 1280 px: Northcrest Home (course reads "Needs transcripts"), the course page (opens on Files, Loom rows "Needs a transcript"), the transcript box (named), a Loom's file page (paste box), the Trailhead course page (Shoulder filled with tick), Topics ("Ankle sprain" reads "Not covered"), and an area page link to a module landing on Files. Also the course page at 390 px.
- [ ] **Step 3:** Burn numbered markers and one-line captions into each PNG (the audit's `annotate` approach). Look at every image.
- [ ] **Step 4:** Confirm `node screenshots/study-ux-review/writecheck.mjs` equals `writecheck.baseline.txt` (nothing saved). Stop the dev server.
