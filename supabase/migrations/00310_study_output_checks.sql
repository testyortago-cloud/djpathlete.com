-- 00310_study_output_checks.sql — "Checked by you" on a topic's page (00309): when a person read the finished text and
--   marked it, and who.
--
-- WRITERS: setStudyTopicCheck (lib/db/study-outputs.ts), from "Mark as checked" and "Undo"; runOutput
--   (functions/src/study/run-write-up.ts) clears both in the write that saves a new text, so a check never stands over
--   words nobody has read. A run going on, or one that failed, leaves the old text and its check alone.
-- READER: getStudyTopicOutput (lib/db/study-outputs.ts), for the topic's page. Only topics have a check today.
--
-- checked_by is null with checked_at set when that person's account has been deleted.
-- DEPLOY ORDER: this must be there before the functions are: every run of every kind writes these columns.

alter table public.study_outputs add column if not exists checked_at timestamptz;
alter table public.study_outputs add column if not exists checked_by uuid references public.users(id) on delete set null;
