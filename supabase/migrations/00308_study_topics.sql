-- 00308_study_topics.sql — Study topics: the subjects a business's courses cover, to keep, remove or type in.
--
-- WRITERS (all in lib/db/study-topics.ts): saveSuggestedTopics, from "Suggest topics" (status 'suggested', with the
--   courses each was found in); addStudyTopic, a topic the coach types ('kept'); keepStudyTopic; and removeStudyTopic.
-- READERS: listStudyTopics (lib/db/study-topics.ts), for the Topics page and for what a new suggestion must not repeat.
--
-- course_ids is empty on a typed topic, and never on a suggestion: that is how removeStudyTopic tells them apart. A
--   typed topic is deleted; a suggestion is marked 'dismissed', so that it is never suggested again.
--   It has NO foreign key (Postgres has none for an array): a deleted course's id stays here, and the page leaves out
--   any id that is not one of the business's courses (lib/study/topic-view.ts).
-- created_by: who typed the topic, or who pressed "Suggest topics".
-- body_area null means no one area, "General" on the page.
--
-- One title per business whatever its capitals: study_topics_business_title. Spacing is made the same by cleanTitle
--   (lib/study/topics.ts) before every write. Two runs at once are settled by this index too.
--
-- body_area CHECK: the same eight codes, in the same order, as STUDY_BODY_AREAS in lib/study/body-areas.ts.
-- __tests__/lib/study/body-areas.test.ts reads this file and fails if they drift.
--
-- TENANCY: every reader filters on business_id. unique (id, business_id) is for composite foreign keys, as in 00304.

create table if not exists public.study_topics (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  title       text not null constraint study_topics_title_len
    check (char_length(title) between 1 and 120 and length(btrim(title)) > 0),
  body_area   text constraint study_topics_body_area_check
    check (body_area in ('knee','ankle','hamstring','hip','back','shoulder','elbow','neck')),
  status      text not null constraint study_topics_status_check
    check (status in ('suggested','kept','dismissed')),
  course_ids  uuid[] not null default '{}',
  created_by  uuid references public.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint study_topics_id_business_key unique (id, business_id)
);
create unique index if not exists study_topics_business_title on public.study_topics (business_id, lower(title));

-- Service role only, like the rest of Study (00304): every read goes through lib/db/study-topics.ts.
alter table public.study_topics enable row level security;
create policy "Service role full access on study_topics"
  on public.study_topics for all to service_role using (true) with check (true);

create trigger set_updated_at before update on public.study_topics
  for each row execute function public.update_updated_at();
