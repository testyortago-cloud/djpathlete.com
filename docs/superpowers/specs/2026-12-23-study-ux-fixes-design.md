# Study UX fixes before Darren's trial — design

Approved 2026-12-23. Source: the UX audit in `screenshots/study-ux-review/` (findings L1, L2, C1, C2, L3, T1).

## Why

Darren's trial checklist has him paste 6 Loom transcripts, check each course's body areas, and look at topic
pages. The audit found that each of those steps misleads or hides something. These six fixes clear them before
the trial. Nothing else in the audit is in scope.

## Goals

- **L1** A Loom with no transcript: its file page stops pointing at a "Read files" button that does not exist.
- **L2** A Loom with no transcript, and a course whose only unread files are such Looms, say what they need.
- **C1** A course's files are reachable without scrolling past the whole overview.
- **C2** The body area buttons show which areas a course is under.
- **L3** The transcript box names the Loom it is for.
- **T1** A topic page that found nothing is not called "Page ready".

## Non-goals

- The other 19 audit findings.
- Starting reading on upload (H2). It spends AI credit without asking, which is the owner's call.
- Any change to how files are read, how areas are found, or what a topic page contains.
- No migration, no new table, no new route.

## Approaches (C1)

- **A. A fifth "Files" tab** in "Study this course". **Chosen.** Keeps the overview where it is, and puts the files
  one press away.
- B. Files above the overview: on the 24-file course the overview drops about 1,500 px.
- C. A "Go to files" link at the top: the page stays 9,340 px long.

The other five each had one sensible way.

## Design

**L1 — file page of a Loom with no transcript** (`SourceViewer`, file page). When the file is a Loom still
`uploaded`, the page says "Study reads a Loom from its transcript." and shows "Open in Loom" and the same "Paste the
transcript" button and box as the course page. After a save the page refreshes. Every other unread file keeps
today's sentence, whose "Read files" button exists for it.

**L2 — status words.**
- File row: a Loom with status `uploaded` reads **"Needs a transcript"**, tone `warning`. Every other `uploaded`
  file still reads "Waiting to be read".
- Course (Home and area pages, `courseStatus`): when no file is failed or stopped, not all are ready, none is
  being read, and every file that is not ready is a Loom with no transcript, the course reads **"Needs a
  transcript"** (one such Loom) or **"Needs transcripts"** (more), tone `warning`. A course that also has an unread
  non-Loom file stays "Waiting to be read", since "Read files" will read that one.
- `courseStatus` needs each file's `kind`, so the file summary Home and the area pages read gains `kind`.
- `isWaitingToBeRead` (the "not read yet" count, twinned in functions/) does not change.

**C1 — "Files" tab.** "Study this course" gets a fifth tab, **Files**, with the file count beside its name. It holds
the module and file list and "Add files", which leave the bottom of the page. The tab that opens first:
- Files, when any file needs Darren: a Loom with no transcript, a failed or unreadable file, a stopped upload,
  or a file waiting to be read.
- Overview otherwise.
- Files, when the address ends in `#module-<id>` (area pages link to a module this way), and the page then goes
  to that module.
The tab switch keeps the house rule: open tab dark with white text, icon on every tab. The file list keeps
refreshing while files are being read, whichever tab is open.

**C2 — body area buttons** (`CourseHeader`). An area the course is under (found in its files, or pressed by him) is
a filled button with a tick. Others stay white. A found area cannot be switched off, as today: its button does
nothing and its hover text says "Found in its files". The sentence under the buttons becomes "Study found these in
its files. Press another area to add it." (shown only when something was found).

**L3 — transcript box.** The title reads "Paste the transcript of: <Loom name>", and the box has an "Open in Loom"
link when the Loom's link is known.

**T1 — topic badge.** A topic page that was made and found nothing (`covered: false`) shows **"Not covered"**, tone
`neutral`, instead of "Page ready", on the Topics list and on area pages.

## Constraints

- Plain words for a coach. Tab switches per the house rule.
- `lib/study` twins of `functions/src/study` are never edited by hand.
- New or changed tests for every changed file; a test that something is kept out has a fake that tries to put it in.
- Targeted tests only; `tsc` clean for touched files; `npm run test:integration:selects` because a select changes.
- Annotated real-app screenshots of each fix on dev (localhost:3050).
- No push without the owner's yes.

## Left to the builder

Component boundaries (where the shared transcript box lives), exact Tailwind classes, and test names.
