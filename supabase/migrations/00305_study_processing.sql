-- 00305_study_processing.sql — when a Study file was sent to be read, and when a task really started reading it.
-- processing_queued_at: written by claimStudyFilesForProcessing (lib/db/study-files.ts) at the click. Reader: the
--   reaper (functions/src/study/reap-stale.ts) fails a file no task started 6 hours after this.
-- processing_started_at: written by processStudyFile (functions/src/study/process-file.ts) when a task starts, and
--   reset to null by the claim. It is the run's token: an older run whose token no longer matches cannot write its
--   result. Reader: the reaper fails a read started 40+ minutes ago.
-- study_files has no updated_at, so nothing else says how long a read has been waiting or running.
alter table public.study_files add column if not exists processing_queued_at timestamptz;
alter table public.study_files add column if not exists processing_started_at timestamptz;
