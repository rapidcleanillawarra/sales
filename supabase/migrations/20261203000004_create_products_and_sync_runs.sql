create extension if not exists pg_trgm with schema extensions;

create table if not exists public.product_sync_runs (
	id uuid primary key default gen_random_uuid(),
	started_by uuid references auth.users(id) on delete set null,
	status text not null default 'running',
	pages_fetched integer not null default 0,
	products_fetched integer not null default 0,
	products_upserted integer not null default 0,
	products_deactivated integer not null default 0,
	error_message text,
	started_at timestamptz not null default now(),
	finished_at timestamptz,
	constraint product_sync_runs_status_check check (status in ('running', 'completed', 'cancelled', 'failed')),
	constraint product_sync_runs_pages_non_negative check (pages_fetched >= 0),
	constraint product_sync_runs_fetched_non_negative check (products_fetched >= 0),
	constraint product_sync_runs_upserted_non_negative check (products_upserted >= 0),
	constraint product_sync_runs_deactivated_non_negative check (products_deactivated >= 0)
);

create table if not exists public.products (
	id bigint generated always as identity primary key,
	maropost_inventory_id text,
	sku text not null,
	model text not null default '',
	is_active boolean not null default true,
	default_price numeric(12,4) not null default 0.0000,
	tax_free boolean not null default false,
	image_url text,
	last_sync_id uuid references public.product_sync_runs(id) on delete set null,
	synced_at timestamptz not null default now(),
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	constraint products_sku_non_blank check (char_length(trim(sku)) > 0 and char_length(sku) <= 100),
	constraint products_default_price_non_negative check (default_price >= 0)
);

create index if not exists product_sync_runs_started_at_idx on public.product_sync_runs (started_at desc);
create index if not exists product_sync_runs_started_by_idx on public.product_sync_runs (started_by);

create unique index if not exists products_sku_uidx on public.products (sku);
create index if not exists products_is_active_sku_idx on public.products (is_active, sku);
create index if not exists products_last_sync_id_idx on public.products (last_sync_id) where is_active = true;
create index if not exists products_sku_trgm_idx on public.products using gin (sku extensions.gin_trgm_ops);
create index if not exists products_model_trgm_idx on public.products using gin (model extensions.gin_trgm_ops);

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_products_updated_at'
		  and tgrelid = 'public.products'::regclass
	) then
		create trigger set_products_updated_at
			before update on public.products
			for each row
			execute function private.set_updated_at();
	end if;
end
$$;

alter table public.order_lines add column if not exists image_url text;

revoke all on public.products, public.product_sync_runs from public, anon;
grant select, insert, update, delete on public.products, public.product_sync_runs to authenticated;

alter table public.products enable row level security;
alter table public.product_sync_runs enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'products' and policyname = 'products_select_admin_or_sales'
	) then
		create policy products_select_admin_or_sales
			on public.products
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'products' and policyname = 'products_insert_superadmin'
	) then
		create policy products_insert_superadmin
			on public.products
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'products' and policyname = 'products_update_superadmin'
	) then
		create policy products_update_superadmin
			on public.products
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'products' and policyname = 'products_delete_superadmin'
	) then
		create policy products_delete_superadmin
			on public.products
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'product_sync_runs' and policyname = 'product_sync_runs_select_superadmin'
	) then
		create policy product_sync_runs_select_superadmin
			on public.product_sync_runs
			for select
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'product_sync_runs' and policyname = 'product_sync_runs_insert_superadmin'
	) then
		create policy product_sync_runs_insert_superadmin
			on public.product_sync_runs
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'product_sync_runs' and policyname = 'product_sync_runs_update_superadmin'
	) then
		create policy product_sync_runs_update_superadmin
			on public.product_sync_runs
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'product_sync_runs' and policyname = 'product_sync_runs_delete_superadmin'
	) then
		create policy product_sync_runs_delete_superadmin
			on public.product_sync_runs
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;
end
$$;
