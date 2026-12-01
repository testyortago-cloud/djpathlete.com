-- The generator's learning loop: a fuller change log, and a default equipment list per coach.
--
-- Why: the 2026-12-01 review of program_exercise_edits (migration 00296) found the log had holes that hid what the
-- coach actually did. A cleared day and a deleted week removed AI picks without a row (34 of 99 edited days were
-- empty), set/rep changes were never recorded, and a removed row lost the slot it had filled. Separately, 3 of 16
-- clients with AI programs had an empty equipment list, which silently made their library bodyweight-only.

-- ── program_exercise_edits ──────────────────────────────────────────────────────────────────────────────────────

alter table public.program_exercise_edits
  -- The slot the AI had filled (program_exercises.slot_role). NULL on rows from before this migration, and on
  -- exercises the coach added.
  -- READER: lib/edit-lessons.ts and its functions twin leave removals from warm_up / activation / cool_down slots
  -- out of the "kinds the coach takes out" lesson. WRITER: the builder's remove, clear-day and delete-week routes.
  add column if not exists slot_role text,
  -- How the exercise left the program. 'single': taken out on its own. 'clear_day' / 'delete_week': it went with
  -- its whole day or week.
  -- READER: the same lesson code. Only 'single' names an exercise to avoid; 'clear_day' counts towards the kinds
  -- the coach replaces; 'delete_week' teaches nothing (a shorter program is not a verdict on its exercises). The
  -- settings page groups the other two into one line each.
  add column if not exists source text not null default 'single',
  -- For action = 'changed': the prescription fields the coach changed on an AI pick, as
  -- {"reps": {"from": "10", "to": "6"}}.
  -- READER: Settings > AI Program Policy, "Learned from your edits" (lib/db/program-exercise-edits.ts). No
  -- generator rule reads it yet: there was no data to design one from. WRITER: the builder's update route.
  add column if not exists changes jsonb;

alter table public.program_exercise_edits drop constraint if exists program_exercise_edits_action_check;
alter table public.program_exercise_edits
  add constraint program_exercise_edits_action_check check (action in ('removed', 'added', 'changed'));

alter table public.program_exercise_edits drop constraint if exists program_exercise_edits_source_check;
alter table public.program_exercise_edits
  add constraint program_exercise_edits_source_check check (source in ('single', 'clear_day', 'delete_week'));

-- ── coach_ai_policy ─────────────────────────────────────────────────────────────────────────────────────────────

-- Equipment to assume for a client whose profile lists none. An empty profile list is ambiguous: the client
-- form's "Bodyweight Only" choice and an unanswered form both save []. The coach who means "nothing" for one run
-- says so with the per-generation equipment override.
-- READER: resolveEffectiveEquipment (functions/src/ai/shared-helpers.ts) through getCoachPolicyFromFn, and the
-- generate dialogs' equipment notice. WRITER: Settings > AI Program Policy (app/api/admin/ai-policy/route.ts).
alter table public.coach_ai_policy
  add column if not exists default_equipment jsonb not null default '[]'::jsonb;

alter table public.coach_ai_policy drop constraint if exists coach_ai_policy_default_equipment_array;
alter table public.coach_ai_policy
  add constraint coach_ai_policy_default_equipment_array check (jsonb_typeof(default_equipment) = 'array');
