create table if not exists public.my_doc_folders (
  id text primary key default gen_random_uuid()::text,
  folder_name text not null check (char_length(folder_name) between 1 and 50),
  created_at timestamptz not null default now()
);

create unique index if not exists my_doc_folders_name_ci_idx
  on public.my_doc_folders (lower(folder_name));

create table if not exists public.my_doc_files (
  file_id text primary key,
  project_id text not null,
  file_name text not null check (char_length(file_name) between 1 and 255),
  file_type text not null,
  file_size bigint not null check (file_size between 1 and 26214400),
  storage_path text not null unique,
  download_url text default null,
  uploaded_at timestamptz not null default now(),
  uploaded_by text not null default 'jarvis-desktop',
  folder_id text not null default 'root',
  folder_name text not null
);

create index if not exists my_doc_files_folder_uploaded_idx
  on public.my_doc_files (folder_id, uploaded_at desc);

alter table public.my_doc_folders enable row level security;
alter table public.my_doc_files enable row level security;

revoke all on public.my_doc_folders, public.my_doc_files from anon, authenticated;
grant all on public.my_doc_folders, public.my_doc_files to service_role;
