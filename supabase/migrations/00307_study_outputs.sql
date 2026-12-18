-- 00307_study_outputs.sql — what Study writes from a course: one row per course and kind.
--
-- WRITERS: claimStudyOutput / failStudyOutput (lib/db/study-outputs.ts) start a run from the course page, or fail it
--   when it could not be sent. generateOverview (functions/src/study/generate-overview.ts) does the rest, and
--   reapStaleStudyOutputs (functions/src/study/reap-stale.ts) fails a run nothing has touched for 40 minutes.
-- READERS: getStudyOutput (lib/db/study-outputs.ts) for the course page and the cost dialog, and generateOverview.
--
-- content is the last FINISHED write-up and changes only when a run finishes, so it stays readable while a new run
--   is going or after one fails. draft is the run in progress: kept when a run fails, so Try again pays only for
--   what is left. The page never shows it.
-- run_token is the run's own key: every write a run makes filters on it, so a run that was replaced changes nothing.
-- cost_usd and dropped_lines describe the latest run, finished or not (a run that carries on adds to them).
-- kind: only 'overview' has a writer today; the other three arrive with the tasks that write them.
--
-- TENANCY: (course_id, business_id) is a composite FK, so a row cannot sit under another business's course.

create table if not exists public.study_outputs (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses(id) on delete cascade,
  course_id     uuid not null,
  kind          text not null constraint study_outputs_kind_check
    check (kind in ('overview','report','audio','slides')),
  status        text not null constraint study_outputs_status_check
    check (status in ('queued','generating','ready','failed')),
  content       jsonb,
  draft         jsonb,
  error         text,
  dropped_lines int not null default 0,
  model         text,
  cost_usd      numeric not null default 0,
  run_token     uuid not null,
  created_by    uuid references public.users(id) on delete set null,
  generated_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint study_outputs_course_kind_key unique (course_id, kind),
  constraint study_outputs_course_business_fkey foreign key (course_id, business_id)
    references public.study_courses (id, business_id) on delete cascade
);
create index if not exists study_outputs_business_id on public.study_outputs (business_id);

-- Service role only (it bypasses RLS): every read goes through lib/db/study-outputs.ts with a business_id predicate.
alter table public.study_outputs enable row level security;

-- updated_at is the reaper's clock: each saved module moves it.
create trigger set_updated_at before update on public.study_outputs
  for each row execute function public.update_updated_at();
