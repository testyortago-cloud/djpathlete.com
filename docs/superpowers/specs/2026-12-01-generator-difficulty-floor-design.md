# Generator: athlete-level working slots and a mobility cap

Date: 2026-12-01. Status: built on `worktree-generator-difficulty-floor`, measured by replay, not deployed.

## Why

Production `program_exercise_edits`, 2026-11-09 to 2026-11-30, 16 AI programs, one coach:

- On the 64 days where the coach removed something, he removed 293 of 545 AI picks (54%).
- All 16 clients are intermediate (6), advanced (2) or elite (8). 57% of the AI picks in their programs are
  beginner-tier. Removal rate: beginner 58%, intermediate 44%, advanced 13%. His adds are 74% intermediate or
  advanced. In 23 swaps, 18 went up a tier and none went down.
- 84% of the pure mobility/flexibility drills the AI picked were removed (51 of 61).
- By week, the AI rows still in those programs are 81% beginner in week 1 and 90% in week 2, then 37% in week 3.

## Causes found in the code

1. **The ceiling's score scale is wrong.** The analyzer was told `max_score` 4 for weeks 1-2 and 6 after, applied
   at the athlete's top tier. The library's `difficulty_score` follows the tier: beginner <= 4 (446 of 448),
   intermediate 5-6 (304 of 328), advanced 7+ (217 of 220). So `validateAssignmentAgainstCeiling` rejected every
   intermediate exercise for an intermediate athlete in weeks 1-2, and every advanced exercise for an advanced or
   elite athlete in every week. Each rejection is a retry, and the retry lands on easier exercises.
2. **The ceiling's tier came from the analyzer, the library filter's from the profile.** They disagreed for 5 of
   the 16 clients (an elite profile analysed as intermediate), so the selector was shown exercises the validator
   then rejected.
3. **Nothing pulled a working slot up to the athlete's level.** The filter is a ceiling only. The selector prompt
   said to prefer the simpler exercise for a "comfortable" mover (7 of the 16) and to put rotator cuff and hip
   mobility work in accessory slots.

## Goals

- An intermediate, advanced or elite athlete gets exercises of their own level in working slots from week 1.
- Pure mobility and flexibility drills stay in warm-up, activation and cool-down slots unless the coach asks.
- A beginner, and an athlete with no recorded level, are generated exactly as before.

## Non-goals

- Learning by attribute, the Blocked prompt, the equipment fallback and richer edit logging (items 3 to 6 of the
  analysis). Not in this change.
- Changing how many advanced exercises an intermediate profile may see. The hard tier ceiling stays.
- Conditioning slots. The coach removed the few there were, but the sample is 15 slots.

## Anti-goals

- A floor on a guessed level. A floor raises difficulty, so it applies only to a level recorded on the profile,
  and never to an athlete whose movement confidence is "learning".
- Asking the selector for something the library cannot give. Scarcity is decided in code, per movement pattern.
- A second rule appended to a prompt that still says the opposite. The contradicting rows are replaced.

## Approaches

1. **Mark the library rows (chosen).** Code decides, per week, which exercises are too easy for this athlete or
   are pure mobility drills, and writes `"prep_only": true` on those rows. The selector's rule is one line: a
   marked row may fill only a warm-up, activation or cool-down slot. The model follows a mark it can see; it does
   not have to compare tiers. A check after selection counts marked exercises in working slots and sends the week
   back when more than one in ten slip through.
2. **A score term in the shortlist.** Rejected: `exercise-filter.ts` only orders a shortlist of up to 300, and the
   selector never sees the score. This is why the edit-learning term has had no visible effect.
3. **A code swap after selection.** Rejected: the exercise notes are written for the exercise picked, and a past
   post-hoc swap replaced push-ups with split squat jumps while every check passed.

## Design

`functions/src/ai/working-slots.ts` (pure, tested):

- `difficultyCeilingFor(level, weeks)`: the athlete's tier, no score cap. Used by both orchestrators. The full
  orchestrator now overwrites the analyzer's `difficulty_ceiling` with it.
- `floorTierFor(recordedLevel, movementConfidence)`: `"intermediate"` for a recorded intermediate, advanced or
  elite level; `null` otherwise, and `null` for a "learning" mover.
- `isFiller(exercise)`: every category is `mobility` or `flexibility`.
- `asksForPrepWork(coachInstructions)`: an allow-list of words (mobility, flexibility, stretching, activation,
  prehab, warm-up, cool-down, movement prep) in the coach's OWN words, not the studio policy. "Recovery" and
  "rest" are in 12 of the 16 instruction texts and ask for no mobility work, so they are not on it.
- `prepOnlyIds(library, week, rules, { avoidIds, exemptIds })`: a mobility drill is marked when the cap is on;
  any other exercise is marked when it is below the floor, unless its movement pattern has fewer than two unused
  at-level exercises per working slot of that pattern, in which case that pattern's easier exercises are released.
  Coach-named, pooled and staple exercises are never marked. A strict pool marks nothing.
- `findWorkingSlotMisses`, `shouldRetryForMisses`, `buildMissFeedback`: the check and its retry text.

Prompts (`prompts.ts`), rows replaced:

- Analyzer rule 20: seven lines of ceiling arithmetic become one line; code sets the values.
- Selector: the "movement competency before load", "progression pathways" and "joint health" bullets, the
  ceiling self-check (it named `max_tier` and `max_score`, which the selector was never sent), and rule 3d.
- Architect: the "joint health is architecture" bullet and rule 19 (exercise counts): when the coach states a
  total, none of it is spent on warm-up, cool-down or activation slots unless the coach asks.

## Left to the builder

- The 10% miss tolerance and the two-spares-per-slot scarcity rule are first guesses. The replay reports how often
  each fires.

## Verification

- `working-slots.test.ts` (20 tests; 14 of 14 mutants killed before the two prompt pins were added), the suites
  that import the changed modules, and `tsc` on `functions/` and the root.
- `scripts/replay-program-generation.ts`: the 12 of the 16 production requests whose athletes exist on the dev
  clone, three weeks each, with a control run on `main` through the same harness.

## Replay results (2026-12-01, dev clone, weeks 1 to 3)

Share of picks by tier, beginner / intermediate / advanced, one run per request:

| | Requests | Rows | B / I / A % | Pure mobility drills in working slots | Selector calls per week | Ceiling rejections |
|---|---|---|---|---|---|---|
| Production as generated | 12 | 556 | 69 / 28 / 3 | not known per slot (45 in all) | not measured | not measured |
| `main`, same harness | 5 | 330 | 72 / 28 / 0 | 19 | 1.73 (26 for 15 weeks) | 41 |
| Branch | 12 | 696 | 21 / 57 / 22 | 10 | 1.06 (38 for 36 weeks) | 0 |

- The ceiling bug shows by week on `main`: 89% beginner in week 1, 90% in week 2, 37% in week 3. The branch is
  17%, 19% and 28%.
- On the five requests run on both sides, `main` is 72 / 28 / 0 and the branch 23 / 53 / 24, and that pair
  includes the regression below. Without it the four pairs go from 72, 45, 77 and 93% beginner to 9, 10, 7
  and 9%.
- The check for marked exercises in working slots never sent a week back (0 retries in 17 branch runs).
- No warm-up, cool-down or activation slot was added for a request that did not ask for mobility work.
- Two athletes have no equipment on their profile and no override, so their library is bodyweight only. They
  improve least: 69 to 27% beginner and 78 to 52%.

### Found by the replay and fixed

A request carrying a "MOBILITY BLOCK" preset that ends "Do not add strength, power, or conditioning slots",
beside the coach's own list of ten exercises by kind, came back as 60 activation and cool-down slots in 2 of 3
branch runs (0 of 2 on `main`). The first wording of architect rule 19 let a mobility request claim any slot.
The rule now says an exercise the coach lists by kind stays a working slot, and a mobility block describes only
the unlisted or auxiliary slots. After that change the same request kept the coach's structure in 3 of 3 runs,
with two cool-down slots a day (two of those runs stopped early, see below).

### Not verified

- OpenRouter answered `402 This request would exceed your available credits` during the last five runs, so
  two of the three confirmation runs stopped after one and two weeks, and the request that asks for "2 mobility
  based exercises" was not re-run with the final rule 19 wording. Its run with the first wording was correct
  (two mobility slots a day).
- One branch run failed with `Response truncated (hit 32000 max_tokens)` in the 12-week plan and passed on a
  rerun. A 240-slot plan sits at that cap on `main` as well; this change does not alter the plan's size.
- Elite athletes now get 36 to 57% advanced exercises in weeks 1 to 3. The coach's own additions were 32%
  advanced. Whether that is right is his call, on real weeks, before this is deployed.
- Weeks 4 to 12, and the week path's own generation (Generate week, Generate day), were not replayed. They share
  the helper and the selector prompt.
