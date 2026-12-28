-- 00315_study_topic_gaps.sql — a topic's page that could not say when to refer someone on puts that question on the list of
-- gaps.
--
-- WRITERS: generateTopic (functions/src/study/generate-topic.ts), when a page is finished: it adds the gap when the page
--   has nothing under "When to refer on", and takes one that is still open off again when it has. removeStudyTopic
--   (lib/db/study-topics.ts) deletes it with a suggested topic, which itself stays as dismissed.
-- READERS: listStudyGaps and hasStudyTopicGap (lib/db/study-questions.ts). listStudyQuestions leaves these out: nobody
--   asked them.
--
-- topic_id is the topic whose page it is from; null for a question that was asked. One gap a topic: a page made again
-- does not bring back one that was dismissed.
-- Such a gap was asked 0 times, cost nothing by itself, and has no embedding: record_study_gap never counts a question
-- with it, because a similarity to null is null.
--
-- TENANCY: (topic_id, business_id) is a composite FK, so a gap cannot sit under another business's topic.
-- DEPLOY ORDER: this must be there before the functions and the web code are.

alter table public.study_questions add column if not exists topic_id uuid;
alter table public.study_questions add constraint study_questions_topic_key unique (topic_id);
alter table public.study_questions add constraint study_questions_topic_business_fkey
  foreign key (topic_id, business_id) references public.study_topics (id, business_id) on delete cascade;

alter table public.study_questions drop constraint study_questions_gap_check;
alter table public.study_questions add constraint study_questions_gap_check
  check (gap_status is null or (not covered and (embedding is not null or topic_id is not null)));
