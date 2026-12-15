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
-- TENANCY AT THE DATABASE (as booking_hosts / coach_calendar_connections in 00240): every parent link is a
-- COMPOSITE foreign key that carries business_id, so a row cannot point at another business's course, module or
-- lesson, and a file's lesson must sit in its module and its module in its course. The single-column FKs this
-- replaces would accept any tenant's id. Deleting a module nulls the file's module_id (its lessons cascade away
-- and null the file's lesson_id); deleting a lesson nulls only lesson_id. SET NULL (cols) needs Postgres 15+.
-- A lesson needs its module: a plain FK on (lesson_id, module_id) skips the lesson-in-module check when module_id
-- is null, so study_files_lesson_needs_module (CHECK) closes that. A module delete nulls module_id while the file
-- may still name a lesson, which that CHECK would refuse mid-delete, so study_files_clear_orphan_lesson() (BEFORE
-- trigger) clears lesson_id at the moment module_id goes from set to null. It does NOT clear a lesson written
-- beside a null module: that stays refused by the CHECK.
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
  updated_at  timestamptz not null default now(),
  constraint study_courses_id_business_key unique (id, business_id)
);
create index if not exists study_courses_business_id on public.study_courses (business_id);

create table if not exists public.study_modules (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  course_id   uuid not null,
  title       text not null,
  position    int not null default 0,
  created_at  timestamptz not null default now(),
  constraint study_modules_id_business_key unique (id, business_id),
  constraint study_modules_id_course_key unique (id, course_id),
  constraint study_modules_course_business_fkey foreign key (course_id, business_id)
    references public.study_courses (id, business_id) on delete cascade
);
create index if not exists study_modules_business_id on public.study_modules (business_id);
create index if not exists study_modules_course_position on public.study_modules (course_id, position);

create table if not exists public.study_lessons (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  module_id   uuid not null,
  title       text not null,
  position    int not null default 0,
  created_at  timestamptz not null default now(),
  constraint study_lessons_id_business_key unique (id, business_id),
  constraint study_lessons_id_module_key unique (id, module_id),
  constraint study_lessons_module_business_fkey foreign key (module_id, business_id)
    references public.study_modules (id, business_id) on delete cascade
);
create index if not exists study_lessons_business_id on public.study_lessons (business_id);
create index if not exists study_lessons_module_position on public.study_lessons (module_id, position);

create table if not exists public.study_files (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null references public.businesses(id) on delete cascade,
  course_id        uuid not null,
  module_id        uuid,
  lesson_id        uuid,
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
  constraint study_files_loom_has_url check (kind <> 'loom' or source_url is not null),
  -- same business as the file
  constraint study_files_course_business_fkey foreign key (course_id, business_id)
    references public.study_courses (id, business_id) on delete cascade,
  constraint study_files_module_business_fkey foreign key (module_id, business_id)
    references public.study_modules (id, business_id) on delete set null (module_id),
  constraint study_files_lesson_business_fkey foreign key (lesson_id, business_id)
    references public.study_lessons (id, business_id) on delete set null (lesson_id),
  -- same course / same module as the file
  constraint study_files_module_course_fkey foreign key (module_id, course_id)
    references public.study_modules (id, course_id) on delete set null (module_id),
  constraint study_files_lesson_module_fkey foreign key (lesson_id, module_id)
    references public.study_lessons (id, module_id) on delete set null (lesson_id),
  constraint study_files_lesson_needs_module check (lesson_id is null or module_id is not null)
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

create or replace function public.study_files_clear_orphan_lesson() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and old.module_id is not null and new.module_id is null then
    new.lesson_id := null;
  end if;
  return new;
end;
$$;

create trigger study_files_clear_orphan_lesson before insert or update on public.study_files
  for each row execute function public.study_files_clear_orphan_lesson();
