-- 00314_study_line_flags.sql — "This reads wrong": the lines of a finished write-up that the coach says are wrong, with
-- his note.
--
-- WRITERS: saveStudyLineFlag / deleteStudyLineFlag (lib/db/study-line-flags.ts), from
--   PUT and DELETE /api/admin/study/outputs/[id]/flags.
-- READERS: getStudyLineFlags (the same file), for the course page and the topic page, which show the flag beside its
--   line. They are also what the prompts are tuned from, read by hand.
--
-- line is the text as it is shown, and that is how a flag finds its line: a write-up has no ids for its lines. One made
-- again with other words does not have that line, so the flag is not shown there any more. The row stays, as it is about
-- what was written; a remake writes the same study_outputs row, so it does not take the flags with it.
-- line_key is md5(line): a paragraph of a report can be longer than an index entry may be, and the text of a course
-- must not be in an address, which is where PostgREST has its filters.
--
-- TENANCY: (output_id, business_id) is a composite FK, so a flag cannot sit under another business's write-up.
-- DEPLOY ORDER: this must be there before the web code is.

alter table public.study_outputs add constraint study_outputs_id_business_key unique (id, business_id);

create table if not exists public.study_line_flags (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  output_id   uuid not null,
  line        text not null constraint study_line_flags_line_check check (length(btrim(line)) > 0),
  line_key    text not null generated always as (md5(line)) stored,
  note        text constraint study_line_flags_note_len check (char_length(note) between 1 and 500),
  created_by  uuid references public.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint study_line_flags_output_line_key unique (output_id, line_key),
  constraint study_line_flags_output_business_fkey foreign key (output_id, business_id)
    references public.study_outputs (id, business_id) on delete cascade
);
create index if not exists study_line_flags_business_id on public.study_line_flags (business_id);

-- Service role only, like the rest of Study (00304): every read goes through lib/db/study-line-flags.ts.
alter table public.study_line_flags enable row level security;
create policy "Service role full access on study_line_flags"
  on public.study_line_flags for all to service_role using (true) with check (true);
