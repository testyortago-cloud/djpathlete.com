# Generator: a learning loop the selector can see

Date: 2026-12-01. Status: built on `worktree-generator-learning-loop`, not deployed; whether the selector obeys the
new marks is NOT yet measured (see Results). Items 3 to 6 of the 2026-12-01 edit
analysis, plus the owner's question "is it possible for us to have a continuous learning log?".

## Why

The app already records every exercise a coach takes out of or puts into an AI program
(`program_exercise_edits`, migration 00296) and every generation reads the last 180 days. Three things keep that
from being a learning loop:

1. **The lesson never reaches the model that picks.** It is one score term in a shortlist of up to 300. The
   program generated on 2026-11-13 still held 30 exercises the coach had already removed elsewhere.
2. **It learns per exercise id only.** 112 of the 175 removed exercises were removed once, so most removals teach
   nothing about the next exercise of the same kind.
3. **The log has holes.** Cleared days, deleted weeks and set/rep changes are not recorded (34 of 99 edited days
   are now empty), and the removed row's slot role is lost.

Separately, 3 of 16 clients have an empty equipment list, which silently makes their library bodyweight-only.

## Decisions the owner made (2026-12-01)

- The learning log is all three: every edit recorded, what was learned shown in plain words, and each new program
  records which lessons it used.
- Empty equipment list: fall back to a coach-set default list. The client form's "Bodyweight Only" choice saves
  the same empty list as an unanswered form, so the app cannot tell them apart; the generate dialog says which
  list is in use, and the per-generation override can still be set to nothing.
- Replays on the dev clone may spend up to $8 on the production OpenRouter key.

## Goals

- An exercise the coach took out of two or more programs is visibly marked for the selector, and one the coach put
  into two or more is marked the other way.
- Kinds of exercise the coach replaces (by category, and loaded against no-equipment) shift the shortlist and are
  stated to the selector in one short note.
- One click blocks an exercise the coach keeps removing.
- A client with no equipment listed gets the coach's default list, and the coach is told.
- The log is complete enough to repeat the 2026-12-01 analysis without guessing.

## Non-goals

- **Difficulty is not a learned dimension.** Code sets the level from the athlete's profile (the 2026-12-01
  difficulty floor). Learning it as well would correct twice, and the coach has not yet said whether the new level
  is right.
- **No lesson from set/rep changes yet.** They are recorded and shown. There is no data to design a rule from.
- **Drag-and-drop moves are not recorded.** Nothing would read them.
- Generate Week and Generate Day use the lessons but do not write a "lessons used" record: that path has no
  generation log row to hold one.

## Anti-goals

- A learned rule that removes an exercise. Lessons stay soft; the Blocked list is the only hard "never".
- A mark on an exercise the coach named, pooled or set as a staple for this program.
- A lesson from thin evidence. Every rule has a minimum count.

## Approaches

1. **Marks on library rows plus a short note (chosen).** The same mechanism as `prep_only`, which the selector
   followed in the replay with no retries. Code decides; the model reads a mark.
2. **A bigger score term only.** Rejected: it is what exists today and it does not reach the selector.
3. **Hard exclusion after N removals.** Rejected: an exercise wrong for three athletes can be right for the
   fourth, and the coach already has Blocked for a deliberate "never".

## Design

**Lessons** (`edit-lessons.ts`, pure, one copy in `functions/src/ai/` and a byte-identical twin in `lib/`, pinned
by a test, because `functions/` cannot import `lib/`):

- Program key: `program_id`, else `client_id`, else one shared "unknown" bucket (a deleted program nulls the id).
- `avoid`: an AI pick removed one at a time from 2+ programs and never added by the coach.
- `prefer`: added to 2+ programs, and to more programs than it was removed from.
- `blockSuggestions`: `avoid` with 3+ programs.
- `tendencies`: the share of a kind among AI picks taken out, against its share among exercises put in. Needs 20
  removals and 10 additions overall; a kind needs 8 removals (or 5 additions) and a 2:1 tilt. Kinds: each
  category, and loaded against no-equipment. Removals from warm-up, activation and cool-down slots are left out.
  Cleared days count here (the coach replaced those picks); deleted weeks never count (a shorter program is not a
  verdict on its exercises).

**Generator** (both orchestrators):

- Library rows carry `"coach": "avoid"` or `"coach": "prefer"`. Named, pooled and staple exercises are never
  marked `avoid`.
- The selector prompt gains one rule for the marks; the per-request text gains the tendencies in words.
- The shortlist score gains a small term per tendency an exercise matches.
- After selection, the run counts avoid-marked and prefer-marked picks. No retry: the marks are soft.
- Full programs save `lessons` in `ai_generation_log.output_summary` (counts, tendencies, how many marked
  exercises were used, and the equipment source).

**Equipment:** `coach_ai_policy.default_equipment`. `resolveEffectiveEquipment` uses it when a profile exists and
lists nothing and there is no override or instruction restriction (source `coach_default`).

**Log** (migration 00303): `slot_role`, `source` (`single`, `clear_day`, `delete_week`) and `changes` (jsonb) on
`program_exercise_edits`; action gains `changed`. Writers: the builder's remove, update, clear-day and delete-week
routes. Only AI picks are recorded for clears and changes. Readers: the lessons above, and Settings > AI Program
Policy.

**Page** ("Learned from your edits"): what the AI has learned in plain words, a "Block" button on exercises taken
out of 3+ programs, changes and cleared days in the list, and "Used in your latest programs". The builder shows
the same "Block" offer in a toast when a removal reaches 3 programs.

## Verification

- Unit tests for the lesson rules, the marks, the equipment resolver and the logging, with mutants for each guard.
- The twin test, `tsc`, the select contract and the migration drift check on the dev clone.
- Replay on the dev clone (seeded with the production edit rows): the same requests on `main` and on the branch,
  counting how many avoid-listed exercises each picks.
- Annotated screenshots of the page, the policy field, the dialog notice and the toast.

## Results (2026-12-01)

Built on `worktree-generator-learning-loop` (base `main@622b5fa0`). Not committed, not deployed.

### Verified

- 127 tests in the 10 functions suites and 126 in the 11 app suites that cover the touched modules; `tsc` reports
  no error in a touched file; select contract 24 of 24 and migration drift 3 of 3 on the dev clone, after
  migration 00303 was applied there. A deliberately misspelled column in a new select failed the contract run.
- 26 of 26 mutants killed (one guard broken at a time: the avoid/prefer rules, the tendency thresholds, the
  exemption of the coach's own choices, the equipment default, the logging filters, the block offer).
- Real app on the dev clone, signed in as the owner (`screenshots/learning-loop/`, `scripts/capture-learning-loop.mjs`):
  the equipment notice with and without a default list, the "Default Equipment" field saving, the block offer
  after a removal, the lessons card, one-click Block. A rep change, a cleared day and a removal made through the
  real routes each wrote the expected log rows.
- With production's edit history copied to the dev clone as counts (213 of 249 edited exercises exist there; 247
  removals and 81 additions), the rules give 44 exercises to avoid, 11 to prefer, 13 block offers, and four
  tendencies: the coach takes out exercises that need no equipment (67 removals against 3 additions),
  flexibility (16 / 1), mobility (64 / 7) and motor control (44 / 6). No "puts in" tendency met the bar.

### Not verified: whether the selector obeys the marks

The replay stopped on OpenRouter `402 This request would exceed your available credits` after two partial branch
runs; every run on `main` failed before its first week. What exists:

| | Rows | Avoid-listed picks | Prefer-listed picks |
|---|---|---|---|
| Before, same two requests and weeks (this morning's runs of today's `main` code) | 98 | 1 | 2 |
| After, this branch (weeks 1-2 of one request, week 1 of another) | 70 | 1 | 4 |
| Before, all 18 of this morning's runs of today's `main` code, weeks 1-3 | 1006 | 75 (7.5%) | 8 (0.8%) |

Two partial runs cannot show an effect on avoid-listed picks: those two requests picked almost none before
either. The requests where they are common were not reached. Prefer-listed picks went from 2 in 98 to 4 in 70,
which is a direction and not a result. This must be replayed before the change is called effective.

Also not verified: the "Used in your latest programs" table with a real row (it needs a completed generation, so
the screenshot shows its empty state), the Generate Week and Generate Day paths, and the equipment default in a
real generation (the resolver is unit-tested; every replayed request carried its own equipment list).

### Found on the way

- The equipment notice was first built into the week/day dialog only. The full-program dialog has no equipment
  field, so it would have stayed silent. Both now render one shared `NoEquipmentNotice`.
- The settings card listed a blocked exercise under "Avoids when it can". Blocked exercises are now left out of
  that sentence.
- The full-program dialog sends the profile's equipment as the per-run override whenever the profile lists any,
  which is why only clients with an empty list reach the default.

### Left on the dev clone

328 edit rows that stand in for production's history (`program_id` and `week_number` null, dated 2026-11-28), ten
rows from the capture script's real edits, and a 12-item default equipment list for the owner.

## After the merge: independent review (2026-12-01)

A fresh reviewer read the whole diff. Its report arrived after `main@cc911615` was pushed and deployed. Findings
and what was done, in a follow-up change:

1. **Pre-existing, not from this work: three routes had no access check.** `POST /api/admin/programs/[id]/exercises`
   and `PATCH` / `DELETE .../exercises/[exerciseId]` never called `auth()`. The proxy only evaluates staff sessions
   under `/api/admin`, so an anonymous or client request reached the handler, and anyone holding a row id could
   add, change or delete a program's exercises through the service-role client. All three now refuse a caller
   without admin access, as the sibling clear-day and delete-week routes always did. Other admin API routes were
   not audited.
2. **The analyzer was not told about the default equipment.** It reads the profile's own (empty) list and is told
   to write `avoid_equipment` constraints, which the validator enforces, so a run could rule out the equipment the
   default had just allowed. `analyzerEquipmentLine` now gives it the default list, as it already got an override.
3. **A strict Exercise Pool was not exempt from the avoid mark** in the full-program path (`preferredIds` is only
   set for a Preferred pool). The exemption now uses the pool ids in both modes.
4. **The 1000-row window was shared with rows no lesson uses.** Set/rep changes and deleted weeks (one row per
   pick) could push real removals out of it. The generator's read and the page's lesson read now leave them out;
   the page reads its "latest changes" separately.
5. **A one-click Block said nothing when it emptied a movement pattern.** It now warns, as the block dialog does.
6. **The equipment notice treated an unreadable policy as "no default set"** and said "bodyweight-only". It now
   says nothing when the policy cannot be read, and treats a profile with no list as an empty one.
7. **"Used in your latest programs" counted lessons, not marks applied, and rows, not exercises.** It now records
   the marks the run applied and the number of different marked exercises it used.
8. Code live before migration 00303 would have failed the settings page and the policy save for that window. Not
   changed: the migration finished before either deploy here. A future change of this shape should say so.

Checked and found sound: variable scope in the long orchestrator function, that no log failure can fail a coach's
action, the migration against the code, that every new read is by coach, the embedded selects, the twin files, and
the new client components.

Not addressed: the default equipment list is the requesting coach's own row (`coach_ai_policy` is keyed by coach,
with no `business_id`), so a program a staff coach generates does not use the owner's default.

Tests for these: 11 of 11 further mutants killed.

## Lessons with context (2026-12-01, later the same day)

The owner, on reading the message for the coach: "what if he brings that exercise back again? ... it should be smart
enough to decide what exercise is best", not "he removed it, so never again".

What already held: an avoid needs 2+ programs and no addition, so putting an exercise back cancels it; the mark is
soft; a named, pooled or staple exercise is never marked; edits expire after 180 days. What did not: the lesson had
no context. An exercise taken out for two elite athletes was marked for a beginner too, and one taken out of
warm-ups was marked for main work.

### Design

- **By athlete level.** An edit counts for the next program only when it was made for a client in the same level
  band: beginner, intermediate, or advanced-and-elite together. An unknown level on either side counts (there is
  nothing to tell them apart by), so a program for an athlete with no recorded level reads every edit, as before.
  This applies to the avoid and prefer lists, the tendencies and the shortlist score.
- **Putting it back.** An addition cancels an avoid only for the band it was made for. An exercise the coach
  removes for elite athletes and adds for beginners is avoided for the first and preferred for the second.
- **Whoever the athlete is.** Taken out of 3+ programs, across 2+ level bands, and never put in at any level: the
  exercise is avoided at every level.
- **By slot kind.** When every removal came from main work, or every one from a warm-up, activation or cool-down
  slot, the avoid says so (`scope`), and it applies only there. Mixed or unrecorded slots give no scope. All of
  production's rows until today have no recorded slot, so this starts to act as new edits arrive.
- **Evidence, not a flag.** A marked library row now carries `"coach"`, `"coach_programs"` (how many programs stand
  behind it) and, when known, `"coach_scope"`. The selector is told that the marks are evidence about what this
  coach wants, that a higher count is stronger, and that when a marked exercise is clearly the best fit and
  nothing else comes close it should use it and say why.
- The settings page stays coach-wide (no athlete to read for) and says, in one paragraph, that the AI counts
  edits by the client's level. A block offer is still for every athlete and carries no scope.
- The client's level is read from `client_profiles` when the edits are read (one extra query). If it cannot be
  read, the edits count for every athlete: the lessons stay, less precise.

### What it changes in production (the rules run as SQL over production's edits, read-only)

| Program for | Exercises marked avoid | Marked prefer |
|---|---|---|
| Before: any athlete | 56 | 14 |
| Advanced or elite | 34 (32 at their level, 2 at every level) | 8 |
| Intermediate | 15 (10 at their level, 5 at every level) | 5 |
| Beginner | 11 (all from the every-level rule) | 0 |

Every production edit has a known level: 218 removals and 65 additions for advanced or elite clients, 75 and 39
for intermediate ones.

### Verified and not

- 146 tests in the 10 functions suites, 47 in the 3 app suites, the twin test, `tsc`, select contract 24 of 24.
  20 of 20 mutants killed (two rules had no failing test at first: an unrecorded slot, and tendencies read across
  levels; both now have one).
- NOT verified: any model behaviour. There are no OpenRouter credits, so nothing here was replayed. In particular
  the new sentence that lets the selector use a marked exercise when it is clearly the best fit has never been
  seen to act, in either direction.
