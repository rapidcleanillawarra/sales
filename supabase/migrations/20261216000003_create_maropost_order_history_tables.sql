create table if not exists public.order_history_sync_runs (
	id uuid primary key default gen_random_uuid(),
	started_by uuid references auth.users(id) on delete set null,
	status text not null default 'running',
	date_from timestamptz not null,
	date_to timestamptz not null,
	order_statuses text[] not null default array['Dispatched']::text[],
	pages_fetched integer not null default 0,
	orders_fetched integer not null default 0,
	orders_imported integer not null default 0,
	orders_updated integer not null default 0,
	orders_skipped integer not null default 0,
	orders_failed integer not null default 0,
	lines_upserted integer not null default 0,
	error_message text,
	started_at timestamptz not null default now(),
	finished_at timestamptz,
	constraint order_history_sync_runs_status_check check (status in ('running', 'completed', 'cancelled', 'failed')),
	constraint order_history_sync_runs_pages_non_negative check (pages_fetched >= 0),
	constraint order_history_sync_runs_fetched_non_negative check (orders_fetched >= 0),
	constraint order_history_sync_runs_imported_non_negative check (orders_imported >= 0),
	constraint order_history_sync_runs_updated_non_negative check (orders_updated >= 0),
	constraint order_history_sync_runs_skipped_non_negative check (orders_skipped >= 0),
	constraint order_history_sync_runs_failed_non_negative check (orders_failed >= 0),
	constraint order_history_sync_runs_lines_non_negative check (lines_upserted >= 0)
);

create index if not exists order_history_sync_runs_started_at_idx
	on public.order_history_sync_runs (started_at desc);

create index if not exists order_history_sync_runs_started_by_idx
	on public.order_history_sync_runs (started_by);

create table if not exists public.order_history_sync_logs (
	id bigint generated always as identity primary key,
	sync_run_id uuid not null references public.order_history_sync_runs(id) on delete cascade,
	level text not null,
	page integer,
	maropost_order_id text,
	customer_username text,
	message text not null,
	created_at timestamptz not null default now(),
	constraint order_history_sync_logs_level_check check (level in ('info', 'warning', 'error')),
	constraint order_history_sync_logs_message_non_blank check (char_length(trim(message)) > 0)
);

create index if not exists order_history_sync_logs_run_id_idx
	on public.order_history_sync_logs (sync_run_id, id asc);

create index if not exists order_history_sync_logs_run_level_idx
	on public.order_history_sync_logs (sync_run_id, level, id asc);

create table if not exists public.maropost_order_history (
	id bigint generated always as identity primary key,
	maropost_order_id text not null,
	customer_id bigint references public.customers(id) on delete set null,
	customer_username text not null default '',
	customer_username_lower text generated always as (lower(trim(customer_username))) stored,
	customer_email text,
	order_status text not null default 'Dispatched',
	date_placed timestamptz not null,
	grand_total numeric(12,2) not null default 0.00,
	last_sync_id uuid references public.order_history_sync_runs(id) on delete set null,
	synced_at timestamptz not null default now(),
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	constraint maropost_order_history_mp_order_id_non_blank check (char_length(trim(maropost_order_id)) > 0)
);

create unique index if not exists maropost_order_history_mp_order_id_uidx
	on public.maropost_order_history (maropost_order_id);

create index if not exists maropost_order_history_customer_id_date_idx
	on public.maropost_order_history (customer_id, date_placed desc)
	where customer_id is not null;

create index if not exists maropost_order_history_username_lower_date_idx
	on public.maropost_order_history (customer_username_lower, date_placed desc)
	where customer_username_lower <> '';

create index if not exists maropost_order_history_date_placed_idx
	on public.maropost_order_history (date_placed desc);

create index if not exists maropost_order_history_last_sync_id_idx
	on public.maropost_order_history (last_sync_id);

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_maropost_order_history_updated_at'
		  and tgrelid = 'public.maropost_order_history'::regclass
	) then
		create trigger set_maropost_order_history_updated_at
			before update on public.maropost_order_history
			for each row
			execute function private.set_updated_at();
	end if;
end
$$;

create table if not exists public.maropost_order_history_lines (
	id bigint generated always as identity primary key,
	order_history_id bigint not null references public.maropost_order_history(id) on delete cascade,
	line_index integer not null default 0,
	maropost_order_id text not null,
	customer_id bigint references public.customers(id) on delete set null,
	customer_username_lower text not null default '',
	date_placed timestamptz not null,
	sku text not null,
	sku_lower text generated always as (lower(trim(sku))) stored,
	product_name text not null default '',
	qty numeric(12,3) not null default 0,
	unit_price numeric(12,4) not null default 0,
	line_total numeric(12,2) not null default 0,
	created_at timestamptz not null default now(),
	constraint maropost_order_history_lines_line_index_non_negative check (line_index >= 0),
	constraint maropost_order_history_lines_sku_non_blank check (char_length(trim(sku)) > 0 and char_length(sku) <= 100),
	constraint maropost_order_history_lines_qty_positive check (qty > 0),
	constraint maropost_order_history_lines_unit_price_non_negative check (unit_price >= 0)
);

create unique index if not exists maropost_order_history_lines_order_line_idx
	on public.maropost_order_history_lines (order_history_id, line_index);

create index if not exists maropost_order_history_lines_order_id_idx
	on public.maropost_order_history_lines (order_history_id);

create index if not exists maropost_order_history_lines_customer_date_idx
	on public.maropost_order_history_lines (customer_id, date_placed desc)
	where customer_id is not null;

create index if not exists maropost_order_history_lines_username_date_idx
	on public.maropost_order_history_lines (customer_username_lower, date_placed desc)
	where customer_username_lower <> '';

create index if not exists maropost_order_history_lines_date_idx
	on public.maropost_order_history_lines (date_placed desc);

create index if not exists maropost_order_history_lines_sku_lower_idx
	on public.maropost_order_history_lines (sku_lower);

create index if not exists products_lower_sku_active_idx
	on public.products (lower(trim(sku)))
	where is_active = true;

revoke all on public.order_history_sync_runs, public.order_history_sync_logs, public.maropost_order_history, public.maropost_order_history_lines from public, anon;
grant select, insert, update, delete on public.order_history_sync_runs, public.order_history_sync_logs, public.maropost_order_history, public.maropost_order_history_lines to authenticated;

alter table public.order_history_sync_runs enable row level security;
alter table public.order_history_sync_logs enable row level security;
alter table public.maropost_order_history enable row level security;
alter table public.maropost_order_history_lines enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_history_sync_runs' and policyname = 'order_history_sync_runs_select_superadmin'
	) then
		create policy order_history_sync_runs_select_superadmin
			on public.order_history_sync_runs
			for select
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_history_sync_runs' and policyname = 'order_history_sync_runs_insert_superadmin'
	) then
		create policy order_history_sync_runs_insert_superadmin
			on public.order_history_sync_runs
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_history_sync_runs' and policyname = 'order_history_sync_runs_update_superadmin'
	) then
		create policy order_history_sync_runs_update_superadmin
			on public.order_history_sync_runs
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_history_sync_runs' and policyname = 'order_history_sync_runs_delete_superadmin'
	) then
		create policy order_history_sync_runs_delete_superadmin
			on public.order_history_sync_runs
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_history_sync_logs' and policyname = 'order_history_sync_logs_select_superadmin'
	) then
		create policy order_history_sync_logs_select_superadmin
			on public.order_history_sync_logs
			for select
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_history_sync_logs' and policyname = 'order_history_sync_logs_insert_superadmin'
	) then
		create policy order_history_sync_logs_insert_superadmin
			on public.order_history_sync_logs
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_history_sync_logs' and policyname = 'order_history_sync_logs_update_superadmin'
	) then
		create policy order_history_sync_logs_update_superadmin
			on public.order_history_sync_logs
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_history_sync_logs' and policyname = 'order_history_sync_logs_delete_superadmin'
	) then
		create policy order_history_sync_logs_delete_superadmin
			on public.order_history_sync_logs
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'maropost_order_history' and policyname = 'maropost_order_history_select_admin_or_sales'
	) then
		create policy maropost_order_history_select_admin_or_sales
			on public.maropost_order_history
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'maropost_order_history' and policyname = 'maropost_order_history_insert_superadmin'
	) then
		create policy maropost_order_history_insert_superadmin
			on public.maropost_order_history
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'maropost_order_history' and policyname = 'maropost_order_history_update_superadmin'
	) then
		create policy maropost_order_history_update_superadmin
			on public.maropost_order_history
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'maropost_order_history' and policyname = 'maropost_order_history_delete_superadmin'
	) then
		create policy maropost_order_history_delete_superadmin
			on public.maropost_order_history
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'maropost_order_history_lines' and policyname = 'maropost_order_history_lines_select_admin_or_sales'
	) then
		create policy maropost_order_history_lines_select_admin_or_sales
			on public.maropost_order_history_lines
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'maropost_order_history_lines' and policyname = 'maropost_order_history_lines_insert_superadmin'
	) then
		create policy maropost_order_history_lines_insert_superadmin
			on public.maropost_order_history_lines
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'maropost_order_history_lines' and policyname = 'maropost_order_history_lines_update_superadmin'
	) then
		create policy maropost_order_history_lines_update_superadmin
			on public.maropost_order_history_lines
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'maropost_order_history_lines' and policyname = 'maropost_order_history_lines_delete_superadmin'
	) then
		create policy maropost_order_history_lines_delete_superadmin
			on public.maropost_order_history_lines
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;
end
$$;
