-- 00311_study_questions.sql — "Ask your courses": the questions asked, their answers, and the gaps they show.
--
-- WRITERS (both in lib/db/study-questions.ts, from POST /api/admin/study/ask): saveStudyQuestion, for a question with an
--   answer or one asked of only some courses or body areas; recordStudyGap, through record_study_gap below, for one that
--   was asked of all the courses and that none of them covers.
-- READERS: record_study_gap, to find a gap already there. The list of questions and of gaps arrives with the page.
--
-- answer is { lines: {text, cites, course_ids}[], left_out: {text, cites, reason}[], unread_files }, cites being
--   study_chunks ids with no foreign key: a file read again leaves ids that are gone, and the page says so. left_out is
--   what was written and paid for but not shown, with the reason. It is for measuring, and never sent to the browser.
--   unread_files is how many of the files it was asked of had not been read then.
-- body_areas and course_ids are the filter the question was asked with: empty for all of them. No foreign key either.
-- gap_status is null for a question that shows no gap, or that a file still being read may answer. 'open' is a gap nobody
--   has dealt with, 'dismissed' one the coach does not want, 'drafted' one that something was made from. Only an open one
--   is counted again.
-- embedding is the question's, kept only to know a near-same question again, so only a gap has one.
-- times_asked and cost_usd grow with every near-same question, and answer and last_asked_at are the latest one's;
--   question, asked_by and created_at stay the first one's. The audit log has what every single one cost.
--
-- body_areas CHECK: the same eight codes, in the same order, as STUDY_BODY_AREAS in lib/study/body-areas.ts.
-- __tests__/lib/study/body-areas.test.ts reads this file and fails if they drift.
--
-- TENANCY: every reader filters on business_id, record_study_gap too.
-- DEPLOY ORDER: this must be there before the web code is: the route reads `similarity`, which the search gets here.

create table if not exists public.study_questions (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses(id) on delete cascade,
  asked_by      uuid references public.users(id) on delete set null,
  question      text not null constraint study_questions_question_len
    check (char_length(question) between 1 and 500 and length(btrim(question)) > 0),
  body_areas    text[] not null default '{}' constraint study_questions_body_areas_check
    check (body_areas <@ array['knee','ankle','hamstring','hip','back','shoulder','elbow','neck']::text[]),
  course_ids    uuid[] not null default '{}',
  covered       boolean not null,
  answer        jsonb not null,
  cost_usd      numeric not null default 0,
  gap_status    text constraint study_questions_gap_status_check check (gap_status in ('open','dismissed','drafted')),
  embedding     vector(384),
  times_asked   int not null default 1,
  created_at    timestamptz not null default now(),
  last_asked_at timestamptz not null default now(),
  constraint study_questions_gap_check check (gap_status is null or (not covered and embedding is not null))
);
create index if not exists study_questions_business_last_asked
  on public.study_questions (business_id, last_asked_at desc);

-- Service role only, like the rest of Study (00304): every read goes through lib/db/study-questions.ts.
alter table public.study_questions enable row level security;
create policy "Service role full access on study_questions"
  on public.study_questions for all to service_role using (true) with check (true);

-- The search of 00306, unchanged but for a last column: `similarity`, 1 minus the cosine distance to the question, for
-- every row, also one that was found by its words only. score is by rank, so the best of 40 bad matches scores as high
-- as the best of 40 good ones; similarity tells them apart. Postgres cannot change what a function returns, so it is
-- dropped and made again, with the same grants.
--
-- The index on the embeddings (HNSW) is approximate, and the filters by business, course and area run after it: it finds
-- some 40 passages of everybody's, and a small course can lose all of them. With few passages the planner does not use
-- it, but when it does, a miss would read as "not covered". So hnsw.iterative_scan: the index goes on until 40 are left
-- after the filters, the nearest first.
-- ponytail: it stops after 20,000 passages (hnsw.max_scan_tuples). Past that many in the table, partition by business.
--
-- Only a superuser may put a setting on a function before the extension that owns it is loaded, and a new connection has
-- not loaded it yet. Reading any vector loads it.
select '[1]'::vector;
drop function if exists public.match_study_chunks(uuid, vector, text, text[], uuid[], int);
create function public.match_study_chunks(
  p_business_id uuid,
  p_embedding vector(384),
  p_query text,
  p_areas text[] default null,
  p_course_ids uuid[] default null,
  p_limit int default 20
)
returns table (
  id uuid,
  business_id uuid,
  course_id uuid,
  file_id uuid,
  "position" int,
  text text,
  page_number int,
  start_seconds numeric,
  end_seconds numeric,
  snapshot_path text,
  body_areas text[],
  created_at timestamptz,
  score double precision,
  similarity double precision
)
language sql
stable
security invoker
set search_path = public
set hnsw.iterative_scan = 'strict_order'
as $$
  with vec as (
    select c.id, row_number() over (order by c.embedding <=> p_embedding) as r
    from public.study_chunks c
    where c.business_id = p_business_id
      and (p_areas is null or c.body_areas && p_areas)
      and (p_course_ids is null or c.course_id = any (p_course_ids))
    order by c.embedding <=> p_embedding
    limit 40
  ),
  q as (
    select websearch_to_tsquery('english', p_query) as tsq
    where nullif(btrim(coalesce(p_query, '')), '') is not null
  ),
  fts as (
    select c.id, row_number() over (order by ts_rank_cd(c.tsv, q.tsq) desc, c.id) as r
    from public.study_chunks c, q
    where c.business_id = p_business_id
      and c.tsv @@ q.tsq
      and (p_areas is null or c.body_areas && p_areas)
      and (p_course_ids is null or c.course_id = any (p_course_ids))
    order by ts_rank_cd(c.tsv, q.tsq) desc, c.id
    limit 40
  ),
  fused as (
    select u.id, sum(1.0 / (60 + u.r))::double precision as score
    from (select * from vec union all select * from fts) u
    group by u.id
  )
  select c.id, c.business_id, c.course_id, c.file_id, c.position, c.text, c.page_number, c.start_seconds,
         c.end_seconds, c.snapshot_path, c.body_areas, c.created_at, f.score, 1 - (c.embedding <=> p_embedding)
  from fused f
  join public.study_chunks c on c.id = f.id and c.business_id = p_business_id
  order by f.score desc, c.id
  limit greatest(coalesce(p_limit, 20), 0)
$$;

revoke execute on function public.match_study_chunks(uuid, vector, text, text[], uuid[], int) from public, anon, authenticated;
grant execute on function public.match_study_chunks(uuid, vector, text, text[], uuid[], int) to service_role;

-- Counts a question that no course covers: with the business's nearest OPEN gap when that is nearly the same question
-- (similarity over 0.9), else as a new open gap. That gap then has the latest answer: files may have been read since.
create or replace function public.record_study_gap(
  p_business_id uuid,
  p_asked_by uuid,
  p_question text,
  p_answer jsonb,
  p_cost_usd numeric,
  p_embedding vector(384)
)
returns table (id uuid, times_asked int)
language plpgsql
volatile
security invoker
set search_path = public
as $$
begin
  -- One at a time for a business: of two near-same questions at once, the second waits here and then finds the first.
  perform pg_advisory_xact_lock(hashtextextended('study_gap ' || p_business_id::text, 0));

  return query
    update public.study_questions q
    set times_asked = q.times_asked + 1,
        last_asked_at = now(),
        cost_usd = q.cost_usd + p_cost_usd,
        answer = p_answer
    where q.business_id = p_business_id
      and q.gap_status = 'open'
      and q.id = (
        select n.id
        from public.study_questions n
        where n.business_id = p_business_id
          and n.gap_status = 'open'
          and 1 - (n.embedding <=> p_embedding) > 0.9
        order by n.embedding <=> p_embedding
        limit 1
      )
    returning q.id, q.times_asked;
  if found then
    return;
  end if;

  return query
    insert into public.study_questions as q
      (business_id, asked_by, question, covered, answer, cost_usd, gap_status, embedding)
    values (p_business_id, p_asked_by, p_question, false, p_answer, p_cost_usd, 'open', p_embedding)
    returning q.id, q.times_asked;
end
$$;

revoke execute on function public.record_study_gap(uuid, uuid, text, jsonb, numeric, vector) from public, anon, authenticated;
grant execute on function public.record_study_gap(uuid, uuid, text, jsonb, numeric, vector) to service_role;
