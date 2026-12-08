alter table public.orders
	add column if not exists emails_last_synced_at timestamptz;

create table if not exists public.order_emails (
	id bigint generated always as identity primary key,
	order_id bigint not null references public.orders(id) on delete cascade,
	internet_message_id text not null,
	graph_message_id text,
	graph_conversation_id text not null default '',
	source_mailbox text not null default '',
	subject text not null default '',
	from_name text,
	from_email text not null default '',
	to_recipients jsonb not null default '[]'::jsonb,
	cc_recipients jsonb not null default '[]'::jsonb,
	body_preview text not null default '',
	body_text text not null default '',
	has_attachments boolean not null default false,
	sent_at timestamptz not null,
	synced_at timestamptz not null default now(),
	created_at timestamptz not null default now(),
	constraint order_emails_internet_message_id_non_blank check (char_length(trim(internet_message_id)) > 0)
);

create unique index if not exists order_emails_order_internet_msg_uidx
	on public.order_emails (order_id, internet_message_id);
create index if not exists order_emails_order_sent_idx
	on public.order_emails (order_id, sent_at asc, id asc);
create index if not exists order_emails_order_conv_idx
	on public.order_emails (order_id, graph_conversation_id);

revoke all on public.order_emails from public, anon;
grant select, insert, update, delete on public.order_emails to authenticated;

alter table public.order_emails enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_emails' and policyname = 'order_emails_select_admin_or_sales'
	) then
		create policy order_emails_select_admin_or_sales
			on public.order_emails
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_emails' and policyname = 'order_emails_insert_admin_or_sales'
	) then
		create policy order_emails_insert_admin_or_sales
			on public.order_emails
			for insert
			to authenticated
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_emails' and policyname = 'order_emails_update_admin_or_sales'
	) then
		create policy order_emails_update_admin_or_sales
			on public.order_emails
			for update
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])))
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_emails' and policyname = 'order_emails_delete_admin_or_sales'
	) then
		create policy order_emails_delete_admin_or_sales
			on public.order_emails
			for delete
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;
end
$$;
