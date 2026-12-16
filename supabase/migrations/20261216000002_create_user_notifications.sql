create table if not exists public.user_notifications (
	id bigint generated always as identity primary key,
	recipient_user_id uuid not null references auth.users(id) on delete cascade,
	order_id bigint not null references public.orders(id) on delete cascade,
	order_number text not null,
	history_log_id bigint references public.order_history_logs(id) on delete cascade,
	order_email_id bigint references public.order_emails(id) on delete cascade,
	event_type text not null,
	category text not null,
	severity text not null default 'info',
	title text not null,
	description text,
	actor_type text not null default 'system',
	actor_user_id uuid references auth.users(id) on delete set null,
	actor_name text,
	actor_email text,
	metadata jsonb not null default '{}'::jsonb,
	occurred_at timestamptz not null default now(),
	read_at timestamptz,
	created_at timestamptz not null default now(),
	constraint user_notifications_category_check check (
		category in ('status', 'email', 'quote', 'maropost', 'edit', 'note')
	),
	constraint user_notifications_severity_check check (
		severity in ('info', 'success', 'warning', 'error')
	),
	constraint user_notifications_actor_type_check check (
		actor_type in ('user', 'customer', 'system')
	),
	constraint user_notifications_title_check check (
		char_length(trim(title)) > 0 and char_length(title) <= 200
	),
	constraint user_notifications_description_check check (
		description is null or char_length(description) <= 500
	)
);

-- Standard unique indexes allow multiple NULLs and support PostgREST ON CONFLICT inference.
create unique index if not exists user_notifications_recipient_history_uidx
	on public.user_notifications (recipient_user_id, history_log_id);

create unique index if not exists user_notifications_recipient_email_uidx
	on public.user_notifications (recipient_user_id, order_email_id);

create index if not exists user_notifications_recipient_unread_idx
	on public.user_notifications (recipient_user_id, occurred_at desc, id desc)
	where read_at is null;

create index if not exists user_notifications_recipient_order_unread_idx
	on public.user_notifications (recipient_user_id, order_id)
	where read_at is null;

create index if not exists user_notifications_recipient_occurred_idx
	on public.user_notifications (recipient_user_id, occurred_at desc, id desc);

create index if not exists user_notifications_order_id_idx
	on public.user_notifications (order_id);

create index if not exists user_notifications_history_log_id_idx
	on public.user_notifications (history_log_id)
	where history_log_id is not null;

create index if not exists user_notifications_order_email_id_idx
	on public.user_notifications (order_email_id)
	where order_email_id is not null;

create index if not exists user_notifications_actor_user_id_idx
	on public.user_notifications (actor_user_id)
	where actor_user_id is not null;

revoke all on public.user_notifications from public, anon;
grant select, update (read_at) on public.user_notifications to authenticated;

alter table public.user_notifications enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'user_notifications'
		  and policyname = 'user_notifications_select_own_admin_or_sales'
	) then
		create policy user_notifications_select_own_admin_or_sales
			on public.user_notifications
			for select
			to authenticated
			using (
				(select auth.uid()) = recipient_user_id
				and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
			);
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'user_notifications'
		  and policyname = 'user_notifications_update_own_admin_or_sales'
	) then
		create policy user_notifications_update_own_admin_or_sales
			on public.user_notifications
			for update
			to authenticated
			using (
				(select auth.uid()) = recipient_user_id
				and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
			)
			with check (
				(select auth.uid()) = recipient_user_id
				and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
			);
	end if;
end
$$;

create table if not exists public.notification_email_sync_state (
	id boolean primary key default true,
	last_polled_at timestamptz,
	last_poll_started_at timestamptz,
	last_message_received_at timestamptz not null default now(),
	last_error text,
	updated_at timestamptz not null default now(),
	constraint notification_email_sync_state_singleton check (id = true)
);

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_notification_email_sync_state_updated_at'
		  and tgrelid = 'public.notification_email_sync_state'::regclass
	) then
		create trigger set_notification_email_sync_state_updated_at
			before update on public.notification_email_sync_state
			for each row
			execute function private.set_updated_at();
	end if;
end
$$;

revoke all on public.notification_email_sync_state from public, anon;
grant select, insert, update on public.notification_email_sync_state to authenticated;

alter table public.notification_email_sync_state enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'notification_email_sync_state'
		  and policyname = 'notification_email_sync_state_select_admin_or_sales'
	) then
		create policy notification_email_sync_state_select_admin_or_sales
			on public.notification_email_sync_state
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'notification_email_sync_state'
		  and policyname = 'notification_email_sync_state_insert_admin_or_sales'
	) then
		create policy notification_email_sync_state_insert_admin_or_sales
			on public.notification_email_sync_state
			for insert
			to authenticated
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'notification_email_sync_state'
		  and policyname = 'notification_email_sync_state_update_admin_or_sales'
	) then
		create policy notification_email_sync_state_update_admin_or_sales
			on public.notification_email_sync_state
			for update
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])))
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;
end
$$;

insert into public.notification_email_sync_state (id, last_message_received_at)
values (true, now())
on conflict (id) do nothing;

create or replace function private.fan_out_order_history_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
	v_order_number text;
	v_order_created_by uuid;
	v_parent_created_by uuid;
	v_title text;
	v_description text;
begin
	if coalesce((new.metadata ->> 'backfilled')::boolean, false) then
		return new;
	end if;

	select
		o.order_number,
		o.created_by,
		parent_o.created_by
	into
		v_order_number,
		v_order_created_by,
		v_parent_created_by
	from public.orders o
	left join public.orders parent_o on parent_o.id = o.parent_order_id
	where o.id = new.order_id;

	if v_order_number is null then
		return new;
	end if;

	v_title := left(coalesce(nullif(trim(new.title), ''), 'Order update'), 200);
	v_description := nullif(left(trim(coalesce(new.description, '')), 500), '');

	insert into public.user_notifications (
		recipient_user_id,
		order_id,
		order_number,
		history_log_id,
		event_type,
		category,
		severity,
		title,
		description,
		actor_type,
		actor_user_id,
		actor_name,
		actor_email,
		metadata,
		occurred_at
	)
	select distinct
		ur.user_id,
		new.order_id,
		v_order_number,
		new.id,
		new.event_type,
		new.category,
		new.severity,
		v_title,
		v_description,
		new.actor_type,
		new.actor_user_id,
		new.actor_name,
		new.actor_email,
		coalesce(new.metadata, '{}'::jsonb),
		coalesce(new.occurred_at, now())
	from public.user_roles ur
	join auth.users u on u.id = ur.user_id
	where (
		ur.role = 'superadmin'::public.app_role
		or (
			ur.role in ('superadmin'::public.app_role, 'sales'::public.app_role)
			and (
				ur.user_id = v_order_created_by
				or ur.user_id = v_parent_created_by
			)
		)
	)
	and (u.banned_until is null or u.banned_until <= now())
	and (new.actor_user_id is null or ur.user_id <> new.actor_user_id)
	on conflict (recipient_user_id, history_log_id) do nothing;

	return new;
end;
$$;

revoke all on function private.fan_out_order_history_notification() from public, anon, authenticated;

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'on_order_history_log_inserted'
		  and tgrelid = 'public.order_history_logs'::regclass
	) then
		create trigger on_order_history_log_inserted
			after insert on public.order_history_logs
			for each row
			execute function private.fan_out_order_history_notification();
	end if;
end
$$;
