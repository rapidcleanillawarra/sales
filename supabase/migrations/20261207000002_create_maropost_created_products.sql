create table if not exists public.maropost_created_products (
	id bigint generated always as identity primary key,
	order_id bigint references public.orders(id) on delete set null,
	order_line_id bigint references public.order_lines(id) on delete set null,
	product_id bigint references public.products(id) on delete set null,
	maropost_inventory_id text,
	sku text not null,
	model text not null,
	brand text not null,
	supplier_id text not null,
	supplier_name text not null default '',
	buy_price numeric(12,4) not null default 0.0000,
	list_price numeric(12,4) not null default 0.0000,
	rrp numeric(12,2) not null default 0.00,
	markup_multiplier numeric(10,4) not null default 1.0000,
	tax_free boolean not null default false,
	approved boolean not null default false,
	image_url text,
	maropost_payload jsonb not null default '{}'::jsonb,
	maropost_response jsonb not null default '{}'::jsonb,
	created_by uuid references auth.users(id) on delete set null,
	created_at timestamptz not null default now(),
	constraint maropost_created_products_sku_non_blank check (char_length(trim(sku)) > 0 and char_length(sku) <= 100),
	constraint maropost_created_products_model_non_blank check (char_length(trim(model)) > 0 and char_length(model) <= 250),
	constraint maropost_created_products_brand_non_blank check (char_length(trim(brand)) > 0),
	constraint maropost_created_products_supplier_id_non_blank check (char_length(trim(supplier_id)) > 0),
	constraint maropost_created_products_buy_price_non_negative check (buy_price >= 0),
	constraint maropost_created_products_list_price_non_negative check (list_price >= 0),
	constraint maropost_created_products_rrp_non_negative check (rrp >= 0),
	constraint maropost_created_products_markup_non_negative check (markup_multiplier >= 0)
);

create index if not exists maropost_created_products_created_at_idx
	on public.maropost_created_products (created_at desc);

create index if not exists maropost_created_products_sku_lower_idx
	on public.maropost_created_products (lower(sku));

create index if not exists maropost_created_products_order_id_idx
	on public.maropost_created_products (order_id)
	where order_id is not null;

create index if not exists maropost_created_products_order_line_id_idx
	on public.maropost_created_products (order_line_id)
	where order_line_id is not null;

create index if not exists maropost_created_products_product_id_idx
	on public.maropost_created_products (product_id)
	where product_id is not null;

create index if not exists maropost_created_products_created_by_idx
	on public.maropost_created_products (created_by)
	where created_by is not null;

revoke all on public.maropost_created_products from public, anon;
grant select, insert, update, delete on public.maropost_created_products to authenticated;

alter table public.maropost_created_products enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'maropost_created_products'
		  and policyname = 'maropost_created_products_select_superadmin'
	) then
		create policy maropost_created_products_select_superadmin
			on public.maropost_created_products
			for select
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'maropost_created_products'
		  and policyname = 'maropost_created_products_insert_superadmin'
	) then
		create policy maropost_created_products_insert_superadmin
			on public.maropost_created_products
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'maropost_created_products'
		  and policyname = 'maropost_created_products_update_superadmin'
	) then
		create policy maropost_created_products_update_superadmin
			on public.maropost_created_products
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'maropost_created_products'
		  and policyname = 'maropost_created_products_delete_superadmin'
	) then
		create policy maropost_created_products_delete_superadmin
			on public.maropost_created_products
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;
end
$$;
