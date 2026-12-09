alter table public.profiles
	add column if not exists contact_number text,
	add column if not exists position text;

do $$
begin
	if not exists (
		select 1 from pg_constraint
		where conname = 'profiles_full_name_length'
		  and conrelid = 'public.profiles'::regclass
	) then
		alter table public.profiles
			add constraint profiles_full_name_length
			check (full_name is null or char_length(full_name) <= 120);
	end if;

	if not exists (
		select 1 from pg_constraint
		where conname = 'profiles_contact_number_length'
		  and conrelid = 'public.profiles'::regclass
	) then
		alter table public.profiles
			add constraint profiles_contact_number_length
			check (contact_number is null or char_length(contact_number) <= 40);
	end if;

	if not exists (
		select 1 from pg_constraint
		where conname = 'profiles_position_length'
		  and conrelid = 'public.profiles'::regclass
	) then
		alter table public.profiles
			add constraint profiles_position_length
			check (position is null or char_length(position) <= 100);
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
	insert into public.profiles (id, email, full_name, contact_number, position)
	values (
		new.id,
		coalesce(new.email, ''),
		nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
		nullif(trim(coalesce(new.raw_user_meta_data ->> 'contact_number', '')), ''),
		nullif(trim(coalesce(new.raw_user_meta_data ->> 'position', '')), '')
	)
	on conflict (id) do update
	set
		email = excluded.email,
		full_name = coalesce(excluded.full_name, public.profiles.full_name),
		contact_number = coalesce(excluded.contact_number, public.profiles.contact_number),
		position = coalesce(excluded.position, public.profiles.position);

	return new;
end;
$$;

grant insert, update on public.profiles to authenticated;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_insert_superadmin'
	) then
		create policy profiles_insert_superadmin
			on public.profiles
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_update_superadmin'
	) then
		create policy profiles_update_superadmin
			on public.profiles
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;
end
$$;
