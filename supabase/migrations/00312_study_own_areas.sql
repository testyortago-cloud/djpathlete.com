-- Study: body areas of the coach's own, beside the eight fixed ones (calf, foot, rib cage).
--
-- READERS / WRITERS:
--   study_areas: lib/db/study-areas.ts (the pages, and every route that is given an area), and
--     functions/src/study/index-file.ts, which tags the passages of a new file with them. Written by add_study_area and
--     delete_study_area below. There is no rename: he deletes the area and adds it again.
-- code goes in the same body_areas columns as the eight, so every filter (search, Ask, a card's list) works on it
--   unchanged. It is random and never made from the label: it is in the address of the area's page, and the site's tags
--   send every address on.
--
-- WHAT A CHECK STILL HOLDS: one of the eight, or a code of the "own-" shape. Not that the area is there: a question
-- keeps the area it was asked of after that area is deleted, and shows "An area you removed", as it does for a course.
-- The routes check that an area is there before they save it.
--
-- THE EIGHT CODES are the same, in the same order, as STUDY_BODY_AREAS in lib/study/body-areas.ts.
-- __tests__/lib/study/body-areas.test.ts reads this file and fails if they drift. 00304, 00306, 00308 and 00311 have the
-- lists this replaces.
--
-- DEPLOY ORDER: this must be there before the functions and the web code are: both read study_areas.

create or replace function public.study_area_codes_ok(p_codes text[]) returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(bool_and(coalesce(
    c = any (array['knee','ankle','hamstring','hip','back','shoulder','elbow','neck']) or c ~ '^own-[0-9a-f]{8}$',
    false)), true)
  from unnest(p_codes) as c
$$;
revoke execute on function public.study_area_codes_ok(text[]) from public, anon, authenticated;
grant execute on function public.study_area_codes_ok(text[]) to service_role;

alter table public.study_courses drop constraint study_courses_body_areas_check;
alter table public.study_courses add constraint study_courses_body_areas_check
  check (public.study_area_codes_ok(body_areas));
alter table public.study_chunks drop constraint study_chunks_body_areas_check;
alter table public.study_chunks add constraint study_chunks_body_areas_check
  check (public.study_area_codes_ok(body_areas));
alter table public.study_questions drop constraint study_questions_body_areas_check;
alter table public.study_questions add constraint study_questions_body_areas_check
  check (public.study_area_codes_ok(body_areas));
alter table public.study_topics drop constraint study_topics_body_area_check;
alter table public.study_topics add constraint study_topics_body_area_check
  check (body_area is null or public.study_area_codes_ok(array[body_area]));

create table if not exists public.study_areas (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  code        text not null default 'own-' || substr(gen_random_uuid()::text, 1, 8)
    constraint study_areas_code_check check (code ~ '^own-[0-9a-f]{8}$'),
  label       text not null constraint study_areas_label_len
    check (char_length(label) between 2 and 40 and length(btrim(label)) > 1),
  created_by  uuid references public.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint study_areas_business_code unique (business_id, code)
);
-- One name per business whatever its capitals. Spacing is made the same by the route.
create unique index if not exists study_areas_business_label on public.study_areas (business_id, lower(label));

alter table public.study_areas enable row level security;
create policy "Service role full access on study_areas"
  on public.study_areas for all to service_role using (true) with check (true);

-- The area and the passages that are about it, or neither: an area without its passages would say "nothing here" of
-- something he has.
create or replace function public.add_study_area(
  p_business_id uuid,
  p_label text,
  p_created_by uuid,
  p_chunk_ids uuid[]
)
returns text
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  v_code text;
begin
  insert into public.study_areas (business_id, label, created_by)
  values (p_business_id, p_label, p_created_by)
  returning code into v_code;

  update public.study_chunks
  set body_areas = array_append(body_areas, v_code)
  where business_id = p_business_id and id = any (p_chunk_ids);

  return v_code;
end
$$;
revoke execute on function public.add_study_area(uuid, text, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.add_study_area(uuid, text, uuid, uuid[]) to service_role;

-- Takes the area off everything that has it, but a question (see above). False when there is no such area.
create or replace function public.delete_study_area(p_business_id uuid, p_code text)
returns boolean
language plpgsql
volatile
security invoker
set search_path = public
as $$
begin
  delete from public.study_areas where business_id = p_business_id and code = p_code;
  if not found then
    return false;
  end if;
  -- He did nothing to those courses, so "Updated" stays: their trigger (00313) looks at this. For this transaction only.
  perform set_config('study.keep_date', 'on', true);
  update public.study_chunks set body_areas = array_remove(body_areas, p_code)
  where business_id = p_business_id and body_areas @> array[p_code];
  update public.study_courses set body_areas = array_remove(body_areas, p_code)
  where business_id = p_business_id and body_areas @> array[p_code];
  update public.study_topics set body_area = null
  where business_id = p_business_id and body_area = p_code;
  return true;
end
$$;
revoke execute on function public.delete_study_area(uuid, text) from public, anon, authenticated;
grant execute on function public.delete_study_area(uuid, text) to service_role;
