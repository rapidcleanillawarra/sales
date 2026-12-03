create table if not exists public.email_settings (
	id boolean primary key default true,
	sender_email text not null default '',
	default_reply_to text not null default '',
	save_to_sent_items boolean not null default true,
	updated_by uuid references auth.users(id) on delete set null,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	constraint email_settings_singleton check (id = true),
	constraint email_settings_sender_email_length check (char_length(sender_email) <= 320),
	constraint email_settings_default_reply_to_length check (char_length(default_reply_to) <= 320)
);

create index if not exists email_settings_updated_by_idx on public.email_settings (updated_by);

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_email_settings_updated_at'
		  and tgrelid = 'public.email_settings'::regclass
	) then
		create trigger set_email_settings_updated_at
			before update on public.email_settings
			for each row
			execute function private.set_updated_at();
	end if;
end
$$;

revoke all on public.email_settings from public, anon;
grant select, insert, update on public.email_settings to authenticated;

alter table public.email_settings enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'email_settings' and policyname = 'email_settings_select_admin_or_sales'
	) then
		create policy email_settings_select_admin_or_sales
			on public.email_settings
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'email_settings' and policyname = 'email_settings_insert_superadmin'
	) then
		create policy email_settings_insert_superadmin
			on public.email_settings
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'email_settings' and policyname = 'email_settings_update_superadmin'
	) then
		create policy email_settings_update_superadmin
			on public.email_settings
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;
end
$$;

insert into public.email_settings (id, sender_email, default_reply_to, save_to_sent_items)
values (true, '', '', true)
on conflict (id) do nothing;
