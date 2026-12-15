create table if not exists public.brochures (
  id bigint generated always as identity primary key,
  title text not null,
  description text not null default '',
  category text not null default 'Product Catalogue',
  brand text not null default '',
  tags text[] not null default '{}'::text[],
  linked_skus text[] not null default '{}'::text[],
  file_name text not null,
  file_path text not null,
  file_url text not null,
  content_type text not null,
  file_size bigint not null,
  thumbnail_path text,
  thumbnail_url text,
  is_active boolean not null default true,
  uploaded_by uuid references auth.users(id) on delete set null,
  uploaded_by_name text,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint brochures_title_length check (char_length(title) between 1 and 180),
  constraint brochures_description_length check (char_length(description) <= 2000),
  constraint brochures_category_length check (char_length(category) <= 80),
  constraint brochures_brand_length check (char_length(brand) <= 100),
  constraint brochures_file_name_length check (char_length(file_name) between 1 and 200),
  constraint brochures_file_path_length check (char_length(file_path) <= 500),
  constraint brochures_file_url_length check (char_length(file_url) <= 1000),
  constraint brochures_content_type_length check (char_length(content_type) <= 150),
  constraint brochures_file_size_bounds check (file_size > 0 and file_size <= 26214400),
  constraint brochures_thumbnail_path_length check (thumbnail_path is null or char_length(thumbnail_path) <= 500),
  constraint brochures_thumbnail_url_length check (thumbnail_url is null or char_length(thumbnail_url) <= 1000)
);

create index if not exists brochures_active_created_idx
  on public.brochures (is_active, created_at desc, id desc);

create index if not exists brochures_category_active_idx
  on public.brochures (category)
  where is_active = true;

create index if not exists brochures_linked_skus_gin_idx
  on public.brochures using gin (linked_skus);

create index if not exists brochures_tags_gin_idx
  on public.brochures using gin (tags);

create index if not exists brochures_uploaded_by_idx
  on public.brochures (uploaded_by);

create index if not exists brochures_updated_by_idx
  on public.brochures (updated_by);

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'set_brochures_updated_at'
      and tgrelid = 'public.brochures'::regclass
  ) then
    create trigger set_brochures_updated_at
      before update on public.brochures
      for each row
      execute function private.set_updated_at();
  end if;
end
$$;

revoke all on public.brochures from public, anon;
grant select, insert, update, delete on public.brochures to authenticated;

alter table public.brochures enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'brochures' and policyname = 'brochures_select_admin_or_sales'
  ) then
    create policy brochures_select_admin_or_sales
      on public.brochures
      for select
      to authenticated
      using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'brochures' and policyname = 'brochures_insert_admin_or_sales'
  ) then
    create policy brochures_insert_admin_or_sales
      on public.brochures
      for insert
      to authenticated
      with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'brochures' and policyname = 'brochures_update_admin_or_sales'
  ) then
    create policy brochures_update_admin_or_sales
      on public.brochures
      for update
      to authenticated
      using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])))
      with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'brochures' and policyname = 'brochures_delete_admin_or_sales'
  ) then
    create policy brochures_delete_admin_or_sales
      on public.brochures
      for delete
      to authenticated
      using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
  end if;
end
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'brochures',
  'brochures',
  true,
  26214400,
  array[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'brochures_select_admin_or_sales'
  ) then
    create policy brochures_select_admin_or_sales
      on storage.objects
      for select
      to authenticated
      using (
        bucket_id = 'brochures'
        and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'brochures_insert_admin_or_sales'
  ) then
    create policy brochures_insert_admin_or_sales
      on storage.objects
      for insert
      to authenticated
      with check (
        bucket_id = 'brochures'
        and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'brochures_update_admin_or_sales'
  ) then
    create policy brochures_update_admin_or_sales
      on storage.objects
      for update
      to authenticated
      using (
        bucket_id = 'brochures'
        and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
      )
      with check (
        bucket_id = 'brochures'
        and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'brochures_delete_admin_or_sales'
  ) then
    create policy brochures_delete_admin_or_sales
      on storage.objects
      for delete
      to authenticated
      using (
        bucket_id = 'brochures'
        and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
      );
  end if;
end
$$;

alter table public.order_quote_approvals
  add column if not exists attached_brochures jsonb not null default '[]'::jsonb;
