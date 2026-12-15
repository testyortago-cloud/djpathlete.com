-- Study: Darren's private course library inside the admin.
--
-- A course holds modules, a module holds lessons, and files (PDFs, documents, images, videos, Loom links)
-- hang off the course and optionally a module or lesson. Every table carries business_id because the product is
-- a multi-tenant SaaS and every reader in lib/db/study-*.ts filters on it.
--
-- READERS / WRITERS (a column with no writer is a labelling gap, so each is named):
--   study_courses: lib/db/study-courses.ts, written by the course routes (P1.2). terms_ok_at is the moment the
--     coach ticked "I'm allowed to keep a copy"; the uploader (P1.3) refuses files for a course without it.
--   study_modules / study_lessons: lib/db/study-modules.ts and study-lessons.ts. position is written by create
--     (max + 1) and by reorder.
--   study_files: lib/db/study-files.ts. The upload route creates the row as 'uploading' with its storage_path
--     assigned up front; later steps move it through uploaded -> processing -> ready (or unreadable / failed) and
--     fill size_bytes, page_count, duration_seconds, processed_at and status_reason.
--
-- body_areas CHECK: this list is the same eight codes, in the same order, as STUDY_BODY_AREAS in
-- lib/study/body-areas.ts. __tests__/lib/study/body-areas.test.ts reads this file and fails if they drift.

create table if not exists public.study_courses (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  title       text not null constraint study_courses_title_len check (char_length(title) between 1 and 200),
  source      text,                                   -- who made the course
  notes       text,
  body_areas  text[] not null default '{}'
    constraint study_courses_body_areas_check
    check (body_areas <@ array['knee','ankle','hamstring','hip','back','shoulder','elbow','neck']::text[]),
  terms_ok_at timestamptz,                            -- when the coach ticked "I'm allowed to keep a copy"
  created_by  uuid references public.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists study_courses_business_id on public.study_courses (business_id);

create table if not exists public.study_modules (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  course_id   uuid not null references public.study_courses(id) on delete cascade,
  title       text not null,
  position    int not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists study_modules_business_id on public.study_modules (business_id);
create index if not exists study_modules_course_position on public.study_modules (course_id, position);

create table if not exists public.study_lessons (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  module_id   uuid not null references public.study_modules(id) on delete cascade,
  title       text not null,
  position    int not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists study_lessons_business_id on public.study_lessons (business_id);
create index if not exists study_lessons_module_position on public.study_lessons (module_id, position);

create table if not exists public.study_files (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null references public.businesses(id) on delete cascade,
  course_id        uuid not null references public.study_courses(id) on delete cascade,
  module_id        uuid references public.study_modules(id) on delete set null,
  lesson_id        uuid references public.study_lessons(id) on delete set null,
  kind             text not null constraint study_files_kind_check
    check (kind in ('pdf','document','image','video','loom')),
  original_name    text not null,
  mime             text,
  size_bytes       bigint,
  storage_path     text,
  source_url       text,
  page_count       int,
  duration_seconds numeric,
  status           text not null default 'uploading' constraint study_files_status_check
    check (status in ('uploading','uploaded','processing','ready','unreadable','failed')),
  status_reason    text,
  processed_at     timestamptz,
  created_at       timestamptz not null default now(),
  -- A Loom file is a link, not an upload. Every other kind gets its storage_path assigned up front, so a path is
  -- not required here (an 'uploading' row is legal).
  constraint study_files_loom_has_url check (kind <> 'loom' or source_url is not null)
);
create index if not exists study_files_business_id on public.study_files (business_id);
create index if not exists study_files_course_id on public.study_files (course_id);
create index if not exists study_files_business_status on public.study_files (business_id, status);

-- Service role only: every read goes through lib/db/study-*.ts with a business_id predicate.
alter table public.study_courses enable row level security;
alter table public.study_modules enable row level security;
alter table public.study_lessons enable row level security;
alter table public.study_files   enable row level security;

create policy "Service role full access on study_courses"
  on public.study_courses for all to service_role using (true) with check (true);
create policy "Service role full access on study_modules"
  on public.study_modules for all to service_role using (true) with check (true);
create policy "Service role full access on study_lessons"
  on public.study_lessons for all to service_role using (true) with check (true);
create policy "Service role full access on study_files"
  on public.study_files for all to service_role using (true) with check (true);

create trigger set_updated_at before update on public.study_courses
  for each row execute function public.update_updated_at();
