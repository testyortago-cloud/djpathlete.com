// INTEGRATION TEST — opt-in: `npm run test:integration:organize`. Excluded from `npm test`.
//
// Runs the four functions of migrations 00312 and 00313 on the DEV CLONE: saving an arrangement of courses or files, and
// adding or deleting a body area. A fake cannot tell what they do: they decide which folders and modules are deleted.
//
// NOTHING STAYS THERE. Everything is one transaction that ends in ROLLBACK, in two businesses that it makes itself. The
// project ref is fixed below, and it refuses to start unless .env.local points at that same clone. It needs
// SUPABASE_ACCESS_TOKEN and fails, never skips, without it.
import { it, expect } from "vitest"

const CLONE_REF = "anjvztjiokcgiyhobknq"

// `now()` is the same in the whole transaction, so the dates start in the past: a date that moved is today's.
const SQL = `
begin;
create temp table seen (n serial, what text, ok boolean) on commit drop;
create function pg_temp.result(q text) returns text language plpgsql as $f$
begin execute q; return 'saved'; exception when others then return sqlstate; end $f$;

do $do$
declare
  biz uuid; other uuid; knee uuid; neck uuid; late uuid;
  f1 uuid := gen_random_uuid(); f2 uuid := gen_random_uuid(); theirs uuid := gen_random_uuid();
  m1 uuid := gen_random_uuid(); m2 uuid := gen_random_uuid(); m3 uuid; lesson uuid;
  a uuid; b uuid; taught uuid;
  code text; chunk uuid; topic uuid;
  old_date constant timestamptz := '2026-01-01';
  none jsonb; one jsonb; two jsonb;
begin
  insert into businesses (name, slug) values ('Organize test', 'organize-test-' || gen_random_uuid()) returning id into biz;
  insert into businesses (name, slug) values ('Organize test 2', 'organize-test-' || gen_random_uuid()) returning id into other;
  insert into study_courses (business_id, title, updated_at) values (biz, 'Knee', old_date) returning id into knee;
  insert into study_courses (business_id, title, updated_at) values (biz, 'Neck', old_date) returning id into neck;

  -- ── courses in folders ──
  none := jsonb_build_object('groups', '[]'::jsonb, 'rest', jsonb_build_array(knee, neck));
  one := jsonb_build_object('groups', jsonb_build_array(
    jsonb_build_object('id', f1, 'title', 'Lower limb', 'items', jsonb_build_array(knee))), 'rest', jsonb_build_array(neck));
  perform arrange_study_courses(biz, one -> 'groups', array[neck], none);
  insert into seen (what, ok) select 'a course is in its new folder, and its date did not move',
    folder_id = f1 and updated_at = old_date from study_courses where id = knee;
  update study_courses set title = 'Knee pain' where id = knee;
  insert into seen (what, ok) select 'a real change does move it', updated_at > old_date from study_courses where id = knee;

  insert into seen (what, ok) values ('a page from before that folder can not save, and deletes nothing',
    pg_temp.result(format('select arrange_study_courses(%L, ''[]'', array[%L,%L]::uuid[], %L)', biz, knee, neck, none)) = 'PT409'
    and exists (select 1 from study_folders where id = f1));
  insert into seen (what, ok) values ('nor one that shows the folder with another name',
    pg_temp.result(format('select arrange_study_courses(%L, ''[]'', ''{}'', %L)', biz,
      jsonb_set(one, '{groups,0,title}', '"Legs"'))) = 'PT409');
  insert into seen (what, ok) values ('nor one that shows a course in another place',
    pg_temp.result(format('select arrange_study_courses(%L, ''[]'', ''{}'', %L)', biz,
      jsonb_set(jsonb_set(one, '{groups,0,items}', '[]'), '{rest}', jsonb_build_array(knee, neck)))) = 'PT409'
    and pg_temp.result(format('select arrange_study_courses(%L, ''[]'', ''{}'', %L)', biz,
      jsonb_set(jsonb_set(one, '{groups,0,items}', jsonb_build_array(knee, neck)), '{rest}', '[]'))) = 'PT409');

  insert into study_courses (business_id, title, folder_id) values (biz, 'Late', f1) returning id into late;
  two := jsonb_build_object('groups', jsonb_build_array(
    jsonb_build_object('id', f2, 'title', 'Neck', 'items', jsonb_build_array(neck)),
    jsonb_build_object('id', f1, 'title', 'Legs', 'items', jsonb_build_array(knee, gen_random_uuid()))), 'rest', '[]'::jsonb);
  perform arrange_study_courses(biz, two -> 'groups', '{}', one);
  insert into seen (what, ok) select 'a course that came after the page was opened stops nothing, and stays where it is',
    folder_id = f1 from study_courses where id = late;
  insert into seen (what, ok) select 'a folder gets its new name', title = 'Legs' from study_folders where id = f1;

  perform arrange_study_courses(biz, one -> 'groups', array[neck], two);
  insert into seen (what, ok) values ('a course that is gone stops nothing, and a folder that was removed is deleted',
    not exists (select 1 from study_folders where id = f2) and (select folder_id is null from study_courses where id = neck));
  perform arrange_study_courses(biz, two -> 'groups', '{}', one);
  insert into seen (what, ok) values ('undo brings the same folder back',
    (select folder_id = f2 from study_courses where id = neck));

  insert into study_folders (id, business_id, title) values (theirs, other, 'theirs');
  insert into seen (what, ok) values ('the folder of another business is refused, and stays as it is',
    pg_temp.result(format('select arrange_study_courses(%L, %L, ''{}'', %L)', biz,
      (two -> 'groups') || jsonb_build_object('id', theirs, 'title', 'mine', 'items', '[]'::jsonb), two)) = 'P0001'
    and (select title = 'theirs' from study_folders where id = theirs));
  perform arrange_study_courses(other, '[]', array[knee], jsonb_build_object('groups', jsonb_build_array(
    jsonb_build_object('id', theirs, 'title', 'theirs', 'items', '[]'::jsonb)), 'rest', jsonb_build_array(knee)));
  insert into seen (what, ok) values ('a save for another business touches nothing of this one',
    (select folder_id = f1 from study_courses where id = knee)
    and (select count(*) = 2 from study_folders where business_id = biz)
    and not exists (select 1 from study_folders where id = theirs));

  -- ── files in modules ──
  insert into study_files (business_id, course_id, kind, original_name, storage_path) values (biz, knee, 'pdf', 'a.pdf', 'test/' || gen_random_uuid()) returning id into a;
  insert into study_files (business_id, course_id, kind, original_name, storage_path) values (biz, knee, 'pdf', 'b.pdf', 'test/' || gen_random_uuid()) returning id into b;
  none := jsonb_build_object('groups', '[]'::jsonb, 'rest', jsonb_build_array(a, b));
  one := jsonb_build_object('groups', jsonb_build_array(
    jsonb_build_object('id', m1, 'title', 'Tests', 'items', jsonb_build_array(a)),
    jsonb_build_object('id', m2, 'title', 'Plan', 'items', jsonb_build_array(b))), 'rest', '[]'::jsonb);
  perform arrange_study_files(biz, knee, one -> 'groups', '{}', none);
  insert into seen (what, ok) values ('files are in their new modules, in this order',
    (select module_id = m1 from study_files where id = a)
    and (select array_agg(title order by position) = array['Tests', 'Plan'] from study_modules where course_id = knee));
  insert into seen (what, ok) values ('a page from before those modules can not save',
    pg_temp.result(format('select arrange_study_files(%L, %L, ''[]'', array[%L,%L]::uuid[], %L)', biz, knee, a, b, none)) = 'PT409');
  insert into seen (what, ok) values ('nor one that shows them in another order',
    pg_temp.result(format('select arrange_study_files(%L, %L, ''[]'', ''{}'', %L)', biz, knee,
      jsonb_set(one, '{groups}', jsonb_build_array(one #> '{groups,1}', one #> '{groups,0}')))) = 'PT409');
  insert into seen (what, ok) values ('nor one that shows a module with another name',
    pg_temp.result(format('select arrange_study_files(%L, %L, ''[]'', ''{}'', %L)', biz, knee,
      jsonb_set(one, '{groups,0,title}', '"Exams"'))) = 'PT409');
  insert into seen (what, ok) values ('nor one that shows a file in another place',
    pg_temp.result(format('select arrange_study_files(%L, %L, ''[]'', ''{}'', %L)', biz, knee,
      jsonb_set(jsonb_set(one, '{groups,0,items}', '[]'), '{rest}', jsonb_build_array(a)))) = 'PT409');
  insert into seen (what, ok) values ('a module can not be saved through another course',
    pg_temp.result(format('select arrange_study_files(%L, %L, %L, ''{}'', %L)', biz, neck, one -> 'groups', none)) = 'P0001');

  perform arrange_study_files(biz, knee, '[]', '{}', one);
  insert into seen (what, ok) values ('a module that still has a file is not deleted',
    (select count(*) = 2 from study_modules where course_id = knee));
  insert into study_lessons (business_id, module_id, title) values (biz, m2, 'Lesson') returning id into lesson;
  insert into study_files (business_id, course_id, module_id, lesson_id, kind, original_name, storage_path)
  values (biz, knee, m2, lesson, 'pdf', 'taught.pdf', 'test/' || gen_random_uuid()) returning id into taught;
  perform arrange_study_files(biz, knee, '[]', array[a, b, taught], one);
  insert into seen (what, ok) values ('an emptied one is, and one with a lesson is not',
    (select array_agg(id) = array[m2] from study_modules where course_id = knee));
  insert into seen (what, ok) values ('a file in a lesson does not move',
    (select module_id = m2 and lesson_id = lesson from study_files where id = taught)
    and (select module_id is null from study_files where id = b));
  insert into seen (what, ok) values ('where a lesson''s file is does not count: he can not move it here',
    pg_temp.result(format('select arrange_study_files(%L, %L, %L, ''{}'', %L)', biz, knee,
      jsonb_build_array(jsonb_build_object('id', m2, 'title', 'Plan', 'items', '[]'::jsonb)),
      jsonb_build_object('groups', jsonb_build_array(jsonb_build_object('id', m2, 'title', 'Plan', 'items', '[]'::jsonb)),
        'rest', jsonb_build_array(a, b, taught)))) = 'saved');

  insert into study_modules (business_id, course_id, title, position) values (biz, knee, 'Later', 9) returning id into m3;
  insert into study_lessons (business_id, module_id, title) values (biz, m3, 'Nothing in it yet');
  perform arrange_study_files(biz, knee, '[]', '{}', jsonb_build_object('rest', '[]'::jsonb, 'groups', jsonb_build_array(
    jsonb_build_object('id', m2, 'title', 'Plan', 'items', '[]'::jsonb),
    jsonb_build_object('id', m3, 'title', 'Later', 'items', '[]'::jsonb))));
  insert into seen (what, ok) values ('a module with only an empty lesson is not deleted either',
    exists (select 1 from study_modules where id = m3));

  -- ── body areas of his own ──
  insert into study_chunks (business_id, course_id, file_id, position, text, embedding, body_areas)
  values (biz, knee, a, 0, 'calf raises', array_fill(0.1, array[384])::vector, array['knee']) returning id into chunk;
  code := add_study_area(biz, 'Calf', null, array[chunk]);
  insert into seen (what, ok) select 'the passage has the new area too',
    body_areas = array['knee', code] and code ~ '^own-[0-9a-f]{8}$' from study_chunks where id = chunk;
  insert into seen (what, ok) values ('the same name in other capitals is refused',
    pg_temp.result(format('select add_study_area(%L, ''CALF'', null, ''{}'')', biz)) = '23505');
  insert into seen (what, ok) values ('a made-up area is refused',
    pg_temp.result(format('update study_courses set body_areas = array[''calf''] where id = %L', neck)) = '23514');
  alter table study_courses disable trigger set_updated_at;
  update study_courses set body_areas = array['knee', code], updated_at = old_date where id = neck;
  alter table study_courses enable trigger set_updated_at;
  insert into study_topics (business_id, title, status, body_area) values (biz, 'Raises', 'kept', code) returning id into topic;
  insert into seen (what, ok) values ('another business can not delete it', not delete_study_area(other, code));
  insert into seen (what, ok) values ('it is deleted', delete_study_area(biz, code) and not delete_study_area(biz, code));
  insert into seen (what, ok) values ('from the passage, the course and the topic',
    (select body_areas = array['knee'] from study_chunks where id = chunk)
    and (select body_areas = array['knee'] from study_courses where id = neck)
    and (select body_area is null from study_topics where id = topic));
  insert into seen (what, ok) select 'and the date of the course did not move', updated_at = old_date from study_courses where id = neck;
end $do$;
select what, ok from seen order by n;
rollback;
`

it("the study functions do what the pages say, on the dev clone", async () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""
  if (new URL(url).host !== `${CLONE_REF}.supabase.co`) throw new Error(`refusing: not the dev clone (${url})`)
  if (!process.env.SUPABASE_ACCESS_TOKEN) throw new Error("SUPABASE_ACCESS_TOKEN is not set in .env.local")
  const res = await fetch(`https://api.supabase.com/v1/projects/${CLONE_REF}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: SQL }),
  })
  if (!res.ok) throw new Error(`Management API ${res.status}: ${await res.text()}`)
  const seen = (await res.json()) as { what: string; ok: boolean | null }[]
  expect(seen.filter((s) => s.ok !== true).map((s) => s.what)).toEqual([])
  expect(seen).toHaveLength(29)
}, 30_000)
