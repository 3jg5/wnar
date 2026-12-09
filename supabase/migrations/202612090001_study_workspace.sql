-- WNAR personal study workspace
-- Apply this migration in Supabase SQL Editor before using My Files / annotations.
-- It is additive: it does not alter existing profiles, files, settings, visits, questions or answers tables.

create extension if not exists pgcrypto;

create table if not exists public.study_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);

create table if not exists public.study_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_type text not null check (source_type in ('drive', 'upload')),
  source_id text not null,
  title text not null check (char_length(trim(title)) between 1 and 240),
  subject text,
  grade text,
  term text,
  storage_path text,
  total_pages integer not null default 0 check (total_pages >= 0),
  current_page integer not null default 1 check (current_page >= 1),
  completed_pages integer[] not null default '{}',
  review_status text not null default 'recent' check (review_status in ('recent', 'in_progress', 'completed')),
  is_favorite boolean not null default false,
  folder_id uuid references public.study_folders(id) on delete set null,
  last_opened_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, source_type, source_id),
  check (
    (source_type = 'drive' and storage_path is null)
    or (source_type = 'upload' and storage_path is not null)
  )
);

create index if not exists study_files_user_recent_idx
  on public.study_files (user_id, last_opened_at desc);
create index if not exists study_files_user_status_idx
  on public.study_files (user_id, review_status);
create index if not exists study_files_user_folder_idx
  on public.study_files (user_id, folder_id);

create table if not exists public.study_annotations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  study_file_id uuid not null references public.study_files(id) on delete cascade,
  page_number integer not null check (page_number >= 1),
  data jsonb not null default '[]'::jsonb,
  revision bigint not null default 1,
  updated_at timestamptz not null default now(),
  unique (user_id, study_file_id, page_number)
);

create index if not exists study_annotations_owner_idx
  on public.study_annotations (user_id, study_file_id, page_number);

create or replace function public.set_study_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists study_folders_updated_at on public.study_folders;
create trigger study_folders_updated_at
before update on public.study_folders
for each row execute function public.set_study_updated_at();

drop trigger if exists study_files_updated_at on public.study_files;
create trigger study_files_updated_at
before update on public.study_files
for each row execute function public.set_study_updated_at();

drop trigger if exists study_annotations_updated_at on public.study_annotations;
create trigger study_annotations_updated_at
before update on public.study_annotations
for each row execute function public.set_study_updated_at();

alter table public.study_folders enable row level security;
alter table public.study_files enable row level security;
alter table public.study_annotations enable row level security;

drop policy if exists "Students manage own study folders" on public.study_folders;
create policy "Students manage own study folders"
on public.study_folders
for all
to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists "Students manage own study files" on public.study_files;
create policy "Students manage own study files"
on public.study_files
for all
to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists "Students manage own annotations" on public.study_annotations;
create policy "Students manage own annotations"
on public.study_annotations
for all
to authenticated
using (
  user_id = auth.uid()
  and exists (
    select 1 from public.study_files f
    where f.id = study_file_id and f.user_id = auth.uid()
  )
)
with check (
  user_id = auth.uid()
  and exists (
    select 1 from public.study_files f
    where f.id = study_file_id and f.user_id = auth.uid()
  )
);

-- Private bucket. Student objects must be stored under: <auth.uid()>/<file-name>.pdf
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'wnar-student-files',
  'wnar-student-files',
  false,
  52428800,
  array['application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = 52428800,
    allowed_mime_types = array['application/pdf'];

drop policy if exists "Students read own WNAR PDFs" on storage.objects;
create policy "Students read own WNAR PDFs"
on storage.objects for select
to authenticated
using (
  bucket_id = 'wnar-student-files'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Students upload own WNAR PDFs" on storage.objects;
create policy "Students upload own WNAR PDFs"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'wnar-student-files'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Students update own WNAR PDFs" on storage.objects;
create policy "Students update own WNAR PDFs"
on storage.objects for update
to authenticated
using (
  bucket_id = 'wnar-student-files'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'wnar-student-files'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Students delete own WNAR PDFs" on storage.objects;
create policy "Students delete own WNAR PDFs"
on storage.objects for delete
to authenticated
using (
  bucket_id = 'wnar-student-files'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- Grant table access to authenticated users; RLS remains the data boundary.
grant select, insert, update, delete on public.study_folders to authenticated;
grant select, insert, update, delete on public.study_files to authenticated;
grant select, insert, update, delete on public.study_annotations to authenticated;
