-- 00306_study_chunks.sql — Study passages: the pieces of a read file that search and the later AI steps cite.
--
-- WRITER: indexStudyFile (functions/src/study/index-file.ts), run by processStudyFile after a reader succeeds and
--   by `scripts/study-process-local.ts --reindex`. It replaces a file's rows (delete by file_id AND business_id,
--   then insert), taking business_id, course_id and file_id from the study_files row, never from input.
-- READERS: lib/db/study-chunks.ts (matchStudyChunks through match_study_chunks below; countStudyChunksByFile).
--
-- start_seconds / end_seconds have no writer yet: they are for video (P2.4) and Loom (P2.5) passages, which are
-- the next two tasks. snapshot_path is relative to the bucket (a PDF page's pages/<n>.webp under the file's folder,
-- or an image file's own storage_path), null for a Word document.
--
-- body_areas CHECK: the same eight codes, in the same order, as STUDY_BODY_AREAS in lib/study/body-areas.ts (and
-- 00304's course CHECK). __tests__/lib/study/body-areas.test.ts reads this file and fails if they drift.
--
-- TENANCY: (file_id, business_id) is a composite FK, so a passage cannot sit under another business's file, and
-- (course_id, business_id) likewise for the course. Every reader passes business_id; match_study_chunks filters
-- on it first in both arms.

create table if not exists public.study_chunks (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses(id),
  course_id     uuid not null references public.study_courses(id) on delete cascade,
  file_id       uuid not null references public.study_files(id) on delete cascade,
  position      int not null,
  text          text not null constraint study_chunks_text_not_blank check (length(btrim(text)) > 0),
  page_number   int,
  start_seconds numeric,
  end_seconds   numeric,
  snapshot_path text,
  body_areas    text[] not null default '{}'
    constraint study_chunks_body_areas_check
    check (body_areas <@ array['knee','ankle','hamstring','hip','back','shoulder','elbow','neck']::text[]),
  embedding     vector(384) not null,
  tsv           tsvector generated always as (to_tsvector('english', text)) stored,
  created_at    timestamptz not null default now(),
  constraint study_chunks_file_position_key unique (file_id, position),
  constraint study_chunks_course_business_fkey foreign key (course_id, business_id)
    references public.study_courses (id, business_id) on delete cascade
);

-- study_files has no (id, business_id) key yet; add one so the passage's file must be in the passage's business.
alter table public.study_chunks drop constraint if exists study_chunks_file_business_fkey;
alter table public.study_files drop constraint if exists study_files_id_business_key;
alter table public.study_files add constraint study_files_id_business_key unique (id, business_id);
alter table public.study_chunks add constraint study_chunks_file_business_fkey foreign key (file_id, business_id)
  references public.study_files (id, business_id) on delete cascade;

create index if not exists study_chunks_embedding on public.study_chunks using hnsw (embedding vector_cosine_ops);
create index if not exists study_chunks_tsv on public.study_chunks using gin (tsv);
create index if not exists study_chunks_business_course on public.study_chunks (business_id, course_id);
create index if not exists study_chunks_file_id on public.study_chunks (file_id);

-- Service role only, like the rest of Study (00304): every read goes through lib/db/study-chunks.ts.
alter table public.study_chunks enable row level security;
create policy "Service role full access on study_chunks"
  on public.study_chunks for all to service_role using (true) with check (true);

-- Hybrid search: the vector top 40 and the full-text top 40, each filtered by business FIRST (and by the optional
-- areas / courses), merged by reciprocal rank fusion with k = 60. A null or blank query skips the full-text arm.
-- ponytail: HNSW is approximate and the business filter runs after it, so a tenant with few rows among many could
-- get fewer than 40 vector hits; with one tenant per few thousand rows this is moot. Add iterative scans
-- (hnsw.iterative_scan) or a per-business partial index when tables grow.
create or replace function public.match_study_chunks(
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
  score double precision
)
language sql
stable
security invoker
set search_path = public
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
         c.end_seconds, c.snapshot_path, c.body_areas, c.created_at, f.score
  from fused f
  join public.study_chunks c on c.id = f.id and c.business_id = p_business_id
  order by f.score desc, c.id
  limit greatest(coalesce(p_limit, 20), 0)
$$;

revoke execute on function public.match_study_chunks(uuid, vector, text, text[], uuid[], int) from public, anon, authenticated;
grant execute on function public.match_study_chunks(uuid, vector, text, text[], uuid[], int) to service_role;
