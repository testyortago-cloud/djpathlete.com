-- 00305_study_processing.sql — when a Study file was sent to be read.
-- Reader: functions/src/study/reap-stale.ts, which fails a file still "processing" 40 minutes after this time
-- (its task died). Writer: claimStudyFilesForProcessing in lib/db/study-files.ts. study_files has no updated_at,
-- so nothing else says how long a read has been running.
alter table public.study_files add column processing_started_at timestamptz;
