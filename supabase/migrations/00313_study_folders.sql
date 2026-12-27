-- Study: folders that hold courses, and saving a whole arrangement at once.
--
-- READERS / WRITERS:
--   study_folders and study_courses.folder_id: lib/db/study-folders.ts, for the list of courses on the Study page and for
--     "Organize". Written only by arrange_study_courses.
-- A folder holds whole courses. A file never moves to another course: an answer names the course a point is from, he
-- says once per course that he may keep a copy, and the course is in the path the file is stored under.
--
-- arrange_study_courses / arrange_study_files save what is on the screen, or nothing. Each group comes with its id, a new
-- one too, so that "Undo" can bring a folder back as the same one. Of what is there:
--   - a folder that is not in the list is deleted, and its courses are in no folder;
--   - a module that is not in the list is deleted only when it has no file and no lesson left;
--   - a course or file that is in no group and not in p_rest is not touched: it was added after the page was opened;
--   - a file that is in a lesson is never moved: the lesson belongs to its module.
--
-- p_was is what the page showed when it was opened: {"groups": as below, "rest": [id, ...]}. When a group was made,
-- renamed, removed or put in another order since, or one of the items is somewhere else now, nothing is saved (PT409,
-- which PostgREST answers as a 409). Without that, a page that was open in a second tab would delete the folders that were
-- made after it. Something that was deleted since is no reason to refuse, and neither is a course or file that is new.
--
-- `Updated` IN THE LIST OF COURSES is study_courses.updated_at, and the list is in its order. Putting a course in a folder
-- is no change to the course, so the trigger now leaves folder_id out. Deleting a body area of his own does not count
-- either: delete_study_area (00312) says so with study.keep_date, for its own transaction only.
--
-- TENANCY: the composite foreign key keeps a course out of another business's folder. Every statement below has
-- business_id, and the id of another business's group is refused.
--
-- DEPLOY ORDER: this must be there before the web code is.

create table if not exists public.study_folders (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  title       text not null constraint study_folders_title_len
    check (char_length(title) between 1 and 200 and length(btrim(title)) > 0),
  created_at  timestamptz not null default now(),
  constraint study_folders_id_business_key unique (id, business_id)
);
create index if not exists study_folders_business_id on public.study_folders (business_id);

alter table public.study_folders enable row level security;
create policy "Service role full access on study_folders"
  on public.study_folders for all to service_role using (true) with check (true);

alter table public.study_courses add column if not exists folder_id uuid;
alter table public.study_courses add constraint study_courses_folder_business_fkey
  foreign key (folder_id, business_id) references public.study_folders (id, business_id) on delete set null (folder_id);
create index if not exists study_courses_folder_id on public.study_courses (folder_id);

drop trigger set_updated_at on public.study_courses;
create trigger set_updated_at before update on public.study_courses
  for each row when (
    old.folder_id is not distinct from new.folder_id
    and current_setting('study.keep_date', true) is distinct from 'on'
  )
  execute function public.update_updated_at();

-- p_folders: [{"id": uuid, "title": text, "items": [course id, ...]}, ...]. In any order: the list has them by name.
create or replace function public.arrange_study_courses(
  p_business_id uuid,
  p_folders jsonb,
  p_rest uuid[],
  p_was jsonb
)
returns void
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  f record;
begin
  -- One at a time for a business.
  perform pg_advisory_xact_lock(hashtextextended('study_folders ' || p_business_id::text, 0));

  if exists (
    select 1
    from (select (e ->> 'id')::uuid as id, e ->> 'title' as title from jsonb_array_elements(p_was -> 'groups') as e) w
    full join (select s.id, s.title from public.study_folders s where s.business_id = p_business_id) d using (id)
    where btrim(w.title) is distinct from btrim(d.title)
  ) or exists (
    select 1
    from (
      select i::uuid as id, (e ->> 'id')::uuid as folder_id
      from jsonb_array_elements(p_was -> 'groups') as e, jsonb_array_elements_text(e -> 'items') as i
      union all
      select i::uuid, null from jsonb_array_elements_text(p_was -> 'rest') as i
    ) w
    join public.study_courses c on c.id = w.id and c.business_id = p_business_id
    where c.folder_id is distinct from w.folder_id
  ) then
    raise exception 'the folders were changed since the page was opened' using errcode = 'PT409';
  end if;

  delete from public.study_folders d
  where d.business_id = p_business_id
    and d.id not in (select (e ->> 'id')::uuid from jsonb_array_elements(p_folders) as e);

  for f in
    select (e ->> 'id')::uuid as id, e ->> 'title' as title, e -> 'items' as items
    from jsonb_array_elements(p_folders) as e
  loop
    insert into public.study_folders as s (id, business_id, title)
    values (f.id, p_business_id, f.title)
    on conflict (id) do update set title = excluded.title
      where s.business_id = p_business_id;
    if not found then
      raise exception 'that folder is not in this business';
    end if;
    update public.study_courses c set folder_id = f.id
    where c.business_id = p_business_id
      and c.id in (select i::uuid from jsonb_array_elements_text(f.items) as i)
      and c.folder_id is distinct from f.id;
  end loop;

  update public.study_courses c set folder_id = null
  where c.business_id = p_business_id and c.id = any (p_rest) and c.folder_id is not null;
end
$$;
revoke execute on function public.arrange_study_courses(uuid, jsonb, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.arrange_study_courses(uuid, jsonb, uuid[], jsonb) to service_role;

-- p_modules: the same, with the ids of the course's files, and in the order the modules are to have.
create or replace function public.arrange_study_files(
  p_business_id uuid,
  p_course_id uuid,
  p_modules jsonb,
  p_rest uuid[],
  p_was jsonb
)
returns void
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  m record;
begin
  perform pg_advisory_xact_lock(hashtextextended('study_modules ' || p_course_id::text, 0));

  -- As above, and the order counts too: listStudyModules (lib/db/study-modules.ts) has the same one.
  if exists (
    select 1
    from (
      select (e.value ->> 'id')::uuid as id, e.value ->> 'title' as title, e.ordinality as place
      from jsonb_array_elements(p_was -> 'groups') with ordinality as e
    ) w
    full join (
      select s.id, s.title, row_number() over (order by s.position, s.id) as place
      from public.study_modules s
      where s.business_id = p_business_id and s.course_id = p_course_id
    ) d using (id)
    where btrim(w.title) is distinct from btrim(d.title) or w.place is distinct from d.place
  ) or exists (
    select 1
    from (
      select i::uuid as id, (e ->> 'id')::uuid as module_id
      from jsonb_array_elements(p_was -> 'groups') as e, jsonb_array_elements_text(e -> 'items') as i
      union all
      select i::uuid, null from jsonb_array_elements_text(p_was -> 'rest') as i
    ) w
    join public.study_files f on f.id = w.id and f.business_id = p_business_id and f.course_id = p_course_id
    where f.lesson_id is null and f.module_id is distinct from w.module_id
  ) then
    raise exception 'the modules were changed since the page was opened' using errcode = 'PT409';
  end if;

  for m in
    select (e.value ->> 'id')::uuid as id, e.value ->> 'title' as title, e.value -> 'items' as items,
           (e.ordinality - 1)::int as position
    from jsonb_array_elements(p_modules) with ordinality as e
  loop
    insert into public.study_modules as s (id, business_id, course_id, title, position)
    values (m.id, p_business_id, p_course_id, m.title, m.position)
    on conflict (id) do update set title = excluded.title, position = excluded.position
      where s.business_id = p_business_id and s.course_id = p_course_id;
    if not found then
      raise exception 'that module is not in this course';
    end if;
    update public.study_files f set module_id = m.id
    where f.business_id = p_business_id and f.course_id = p_course_id
      and f.id in (select i::uuid from jsonb_array_elements_text(m.items) as i)
      and f.lesson_id is null
      and f.module_id is distinct from m.id;
  end loop;

  update public.study_files f set module_id = null
  where f.business_id = p_business_id and f.course_id = p_course_id
    and f.id = any (p_rest) and f.lesson_id is null and f.module_id is not null;

  delete from public.study_modules d
  where d.business_id = p_business_id and d.course_id = p_course_id
    and d.id not in (select (e ->> 'id')::uuid from jsonb_array_elements(p_modules) as e)
    and not exists (select 1 from public.study_files f where f.module_id = d.id)
    and not exists (select 1 from public.study_lessons l where l.module_id = d.id);
end
$$;
revoke execute on function public.arrange_study_files(uuid, uuid, jsonb, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.arrange_study_files(uuid, uuid, jsonb, uuid[], jsonb) to service_role;
