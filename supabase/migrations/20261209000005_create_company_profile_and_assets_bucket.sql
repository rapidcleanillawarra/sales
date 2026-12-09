create table if not exists public.company_profile (
	id boolean primary key default true,
	company_name text not null default '',
	abn_acn text not null default '',
	phone text not null default '',
	email text not null default '',
	website text not null default '',
	street_address text not null default '',
	street_address_2 text not null default '',
	suburb_city text not null default '',
	state text not null default '',
	postal_code text not null default '',
	country text not null default 'Australia',
	logo_path text,
	logo_url text,
	updated_by uuid references auth.users(id) on delete set null,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	constraint company_profile_singleton check (id = true),
	constraint company_profile_company_name_length check (char_length(company_name) <= 150),
	constraint company_profile_abn_acn_length check (char_length(abn_acn) <= 60),
	constraint company_profile_phone_length check (char_length(phone) <= 40),
	constraint company_profile_email_length check (char_length(email) <= 320),
	constraint company_profile_website_length check (char_length(website) <= 255),
	constraint company_profile_street_address_length check (char_length(street_address) <= 120),
	constraint company_profile_street_address_2_length check (char_length(street_address_2) <= 120),
	constraint company_profile_suburb_city_length check (char_length(suburb_city) <= 80),
	constraint company_profile_state_length check (char_length(state) <= 50),
	constraint company_profile_postal_code_length check (char_length(postal_code) <= 20),
	constraint company_profile_country_length check (char_length(country) <= 80),
	constraint company_profile_logo_path_length check (logo_path is null or char_length(logo_path) <= 500),
	constraint company_profile_logo_url_length check (logo_url is null or char_length(logo_url) <= 1000)
);

create index if not exists company_profile_updated_by_idx on public.company_profile (updated_by);

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_company_profile_updated_at'
		  and tgrelid = 'public.company_profile'::regclass
	) then
		create trigger set_company_profile_updated_at
			before update on public.company_profile
			for each row
			execute function private.set_updated_at();
	end if;
end
$$;

revoke all on public.company_profile from public, anon;
grant select, insert, update on public.company_profile to authenticated;

alter table public.company_profile enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'company_profile' and policyname = 'company_profile_select_admin_or_sales'
	) then
		create policy company_profile_select_admin_or_sales
			on public.company_profile
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'company_profile' and policyname = 'company_profile_insert_superadmin'
	) then
		create policy company_profile_insert_superadmin
			on public.company_profile
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'company_profile' and policyname = 'company_profile_update_superadmin'
	) then
		create policy company_profile_update_superadmin
			on public.company_profile
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;
end
$$;

insert into public.company_profile (id)
values (true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
	'company-assets',
	'company-assets',
	true,
	2097152,
	array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']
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
		where schemaname = 'storage'
		  and tablename = 'objects'
		  and policyname = 'company_assets_select_admin_or_sales'
	) then
		create policy company_assets_select_admin_or_sales
			on storage.objects
			for select
			to authenticated
			using (
				bucket_id = 'company-assets'
				and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
			);
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'storage'
		  and tablename = 'objects'
		  and policyname = 'company_assets_insert_superadmin'
	) then
		create policy company_assets_insert_superadmin
			on storage.objects
			for insert
			to authenticated
			with check (
				bucket_id = 'company-assets'
				and (select private.is_superadmin())
			);
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'storage'
		  and tablename = 'objects'
		  and policyname = 'company_assets_update_superadmin'
	) then
		create policy company_assets_update_superadmin
			on storage.objects
			for update
			to authenticated
			using (
				bucket_id = 'company-assets'
				and (select private.is_superadmin())
			)
			with check (
				bucket_id = 'company-assets'
				and (select private.is_superadmin())
			);
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'storage'
		  and tablename = 'objects'
		  and policyname = 'company_assets_delete_superadmin'
	) then
		create policy company_assets_delete_superadmin
			on storage.objects
			for delete
			to authenticated
			using (
				bucket_id = 'company-assets'
				and (select private.is_superadmin())
			);
	end if;
end
$$;
