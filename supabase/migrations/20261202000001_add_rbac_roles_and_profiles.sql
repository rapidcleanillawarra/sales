create schema if not exists private;

do $$
begin
	if not exists (
		select 1
		from pg_type t
		join pg_namespace n on n.oid = t.typnamespace
		where t.typname = 'app_role' and n.nspname = 'public'
	) then
		create type public.app_role as enum ('superadmin', 'sales');
	end if;
end
$$;

create table if not exists public.profiles (
	id uuid primary key references auth.users(id) on delete cascade,
	email text not null,
	full_name text,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);

create table if not exists public.user_roles (
	user_id uuid primary key references auth.users(id) on delete cascade,
	role public.app_role not null,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);

create index if not exists user_roles_role_idx on public.user_roles (role);

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
	new.updated_at = now();
	return new;
end;
$$;

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_profiles_updated_at'
		  and tgrelid = 'public.profiles'::regclass
	) then
		create trigger set_profiles_updated_at
			before update on public.profiles
			for each row
			execute function private.set_updated_at();
	end if;

	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_user_roles_updated_at'
		  and tgrelid = 'public.user_roles'::regclass
	) then
		create trigger set_user_roles_updated_at
			before update on public.user_roles
			for each row
			execute function private.set_updated_at();
	end if;
end
$$;

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
	insert into public.profiles (id, email, full_name)
	values (
		new.id,
		coalesce(new.email, ''),
		nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), '')
	)
	on conflict (id) do update
	set
		email = excluded.email,
		full_name = coalesce(excluded.full_name, public.profiles.full_name);

	return new;
end;
$$;

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'on_auth_user_created_or_updated'
		  and tgrelid = 'auth.users'::regclass
	) then
		create trigger on_auth_user_created_or_updated
			after insert or update of email on auth.users
			for each row
			execute function private.handle_new_user();
	end if;
end
$$;

create or replace function private.current_user_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
	select role
	from public.user_roles
	where user_id = (select auth.uid())
	limit 1;
$$;

create or replace function private.is_superadmin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
	select exists (
		select 1
		from public.user_roles
		where user_id = (select auth.uid())
		  and role = 'superadmin'
	);
$$;

create or replace function private.has_any_role(allowed_roles public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
	select exists (
		select 1
		from public.user_roles
		where user_id = (select auth.uid())
		  and role = any(allowed_roles)
	);
$$;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

revoke all on function private.current_user_role(), private.is_superadmin(), private.has_any_role(public.app_role[]) from public, anon;
grant execute on function private.current_user_role(), private.is_superadmin(), private.has_any_role(public.app_role[]) to authenticated;

revoke all on public.profiles, public.user_roles from public, anon;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.user_roles to authenticated;

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_select_own_or_superadmin'
	) then
		create policy profiles_select_own_or_superadmin
			on public.profiles
			for select
			to authenticated
			using (
				(select auth.uid()) = id
				or (select private.is_superadmin())
			);
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'user_roles' and policyname = 'user_roles_select_own_or_superadmin'
	) then
		create policy user_roles_select_own_or_superadmin
			on public.user_roles
			for select
			to authenticated
			using (
				(select auth.uid()) = user_id
				or (select private.is_superadmin())
			);
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'user_roles' and policyname = 'user_roles_insert_superadmin'
	) then
		create policy user_roles_insert_superadmin
			on public.user_roles
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'user_roles' and policyname = 'user_roles_update_superadmin'
	) then
		create policy user_roles_update_superadmin
			on public.user_roles
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'user_roles' and policyname = 'user_roles_delete_superadmin'
	) then
		create policy user_roles_delete_superadmin
			on public.user_roles
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;
end
$$;

insert into public.profiles (id, email, full_name)
select
	u.id,
	coalesce(u.email, ''),
	nullif(trim(coalesce(u.raw_user_meta_data ->> 'full_name', '')), '')
from auth.users u
on conflict (id) do update
set email = excluded.email;

insert into public.user_roles (user_id, role)
select u.id, 'superadmin'::public.app_role
from auth.users u
where lower(u.email) = 'marketing@rapidcleanillawarra.com.au'
on conflict (user_id) do update
set role = 'superadmin'::public.app_role;
