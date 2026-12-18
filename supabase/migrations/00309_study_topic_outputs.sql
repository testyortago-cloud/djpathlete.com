-- 00309_study_topic_outputs.sql — a topic's page (00308) is a study_outputs row (00307) of a new kind, 'topic'. The claim,
--   the run token, the draft, the cost, the reaper and the task are the ones every other kind uses.
--
-- WRITERS: claimStudyOutput / failStudyOutput (lib/db/study-outputs.ts), from the topic's generate route; generateTopic
--   (functions/src/study/generate-topic.ts) does the rest; reapStaleStudyOutputs fails a run that died.
-- READERS: getStudyTopicOutput (lib/db/study-outputs.ts) and generateTopic. Every reader of the other kinds filters on
--   course_id, which a topic's row does not have, so none of them can meet one.
--
-- A topic's page is written from ALL of the business's courses, so it belongs to a topic and to no course: course_id is
--   null on it, and topic_id is null on every other kind (study_outputs_subject_check). One page a topic
--   (study_outputs_topic_key); unique (course_id, kind) still holds for the rest, because nulls never clash.
-- Deleting a topic deletes its page. A dismissed suggestion keeps its row, and so its page. Deleting a course does not
--   touch a page that cites it: the citations of passages that are gone are shown as removed.
--
-- TENANCY: (topic_id, business_id) is a composite FK, so a page cannot sit under another business's topic.

alter table public.study_outputs alter column course_id drop not null;
alter table public.study_outputs add column if not exists topic_id uuid;

alter table public.study_outputs drop constraint if exists study_outputs_kind_check;
alter table public.study_outputs add constraint study_outputs_kind_check
  check (kind in ('overview','report','audio','slides','topic'));

alter table public.study_outputs drop constraint if exists study_outputs_subject_check;
alter table public.study_outputs add constraint study_outputs_subject_check check (
  case when kind = 'topic' then topic_id is not null and course_id is null
       else course_id is not null and topic_id is null end
);

alter table public.study_outputs drop constraint if exists study_outputs_topic_key;
alter table public.study_outputs add constraint study_outputs_topic_key unique (topic_id);

alter table public.study_outputs drop constraint if exists study_outputs_topic_business_fkey;
alter table public.study_outputs add constraint study_outputs_topic_business_fkey foreign key (topic_id, business_id)
  references public.study_topics (id, business_id) on delete cascade;
