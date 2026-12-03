create sequence if not exists public.orders_number_seq start with 1 increment by 1;

revoke all on sequence public.orders_number_seq from public, anon, authenticated;

create table if not exists public.orders (
	id bigint generated always as identity primary key,
	order_number text not null,
	customer_id bigint references public.customers(id) on delete set null,
	shipping_address_id bigint references public.customer_shipping_addresses(id) on delete set null,
	sales_channel text not null default 'Control Panel',
	order_type text not null default 'Sales Order',
	status text not null default 'New',
	doc_template text not null default 'Default',
	billing_first_name text,
	billing_last_name text,
	billing_company text,
	billing_street_address text,
	billing_street_address_2 text,
	billing_country text not null default 'Australia',
	billing_postal_code text,
	billing_suburb_city text,
	billing_state text,
	billing_phone text,
	billing_fax text,
	billing_email text,
	purchase_order_number text,
	date_required date,
	shipping_first_name text,
	shipping_last_name text,
	shipping_company text,
	shipping_street_address text,
	shipping_street_address_2 text,
	shipping_country text not null default 'Australia',
	shipping_postal_code text,
	shipping_suburb_city text,
	shipping_state text,
	shipping_phone text,
	shipping_fax text,
	tax_reference text,
	customer_instructions text,
	internal_notes text,
	tax_inclusive boolean not null default false,
	tax_rate numeric(6,3) not null default 10.000,
	shipping_weight numeric(10,4) not null default 0.0000,
	shipping_option text not null default 'Special Shipping | FREE (Same Day)',
	shipping_discount_amount numeric(12,2) not null default 0.00,
	shipping_discount_percent numeric(5,2) not null default 0.00,
	shipping_cost numeric(12,2) not null default 0.00,
	tax_free_shipping boolean not null default false,
	signature_required boolean not null default true,
	product_subtotal numeric(12,2) not null default 0.00,
	shipping_subtotal numeric(12,2) not null default 0.00,
	discount_subtotal numeric(12,2) not null default 0.00,
	surcharge_percent numeric(5,2) not null default 0.00,
	surcharge_amount numeric(12,2) not null default 0.00,
	tax_amount numeric(12,2) not null default 0.00,
	grand_total numeric(12,2) not null default 0.00,
	amount_paid numeric(12,2) not null default 0.00,
	amount_owed numeric(12,2) not null default 0.00,
	created_by uuid references auth.users(id) on delete set null,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	constraint orders_order_number_non_blank check (char_length(trim(order_number)) > 0 and char_length(order_number) <= 30),
	constraint orders_order_type_check check (order_type in ('Sales Order', 'Quote')),
	constraint orders_status_check check (status in ('New', 'Pending', 'Approved', 'Pick', 'Pack', 'Dispatched', 'Completed', 'Cancelled')),
	constraint orders_tax_rate_range check (tax_rate >= 0 and tax_rate <= 100),
	constraint orders_shipping_weight_non_negative check (shipping_weight >= 0),
	constraint orders_shipping_discount_amount_non_negative check (shipping_discount_amount >= 0),
	constraint orders_shipping_discount_percent_range check (shipping_discount_percent >= 0 and shipping_discount_percent <= 100),
	constraint orders_shipping_cost_non_negative check (shipping_cost >= 0),
	constraint orders_surcharge_percent_range check (surcharge_percent >= 0 and surcharge_percent <= 100)
);

create table if not exists public.order_lines (
	id bigint generated always as identity primary key,
	order_id bigint not null references public.orders(id) on delete cascade,
	sort_order integer not null default 0,
	status text not null default 'New',
	qty integer not null default 1,
	bko integer not null default 0,
	sku text not null,
	name text not null,
	warehouse text not null default 'Rapidclean',
	unit_price numeric(12,4) not null default 0.0000,
	discount_percent numeric(5,2) not null default 0.00,
	coupon_discount numeric(12,2) not null default 0.00,
	line_total numeric(12,3) not null default 0.000,
	tax_free boolean not null default false,
	line_note text,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	constraint order_lines_status_check check (status in ('New', 'Backorder', 'Committed', 'Dispatched', 'Cancelled')),
	constraint order_lines_qty_non_negative check (qty >= 0),
	constraint order_lines_bko_non_negative check (bko >= 0),
	constraint order_lines_sku_non_blank check (char_length(trim(sku)) > 0 and char_length(sku) <= 100),
	constraint order_lines_name_non_blank check (char_length(trim(name)) > 0 and char_length(name) <= 250),
	constraint order_lines_unit_price_non_negative check (unit_price >= 0),
	constraint order_lines_discount_percent_range check (discount_percent >= 0 and discount_percent <= 100),
	constraint order_lines_coupon_discount_non_negative check (coupon_discount >= 0),
	constraint order_lines_line_total_non_negative check (line_total >= 0)
);

create unique index if not exists orders_order_number_lower_uidx on public.orders (lower(order_number));
create index if not exists orders_customer_id_idx on public.orders (customer_id);
create index if not exists orders_shipping_address_id_idx on public.orders (shipping_address_id);
create index if not exists orders_created_by_idx on public.orders (created_by);
create index if not exists orders_created_at_idx on public.orders (created_at desc);
create index if not exists orders_type_status_idx on public.orders (order_type, status);
create index if not exists order_lines_order_id_sort_idx on public.order_lines (order_id, sort_order);

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_orders_updated_at'
		  and tgrelid = 'public.orders'::regclass
	) then
		create trigger set_orders_updated_at
			before update on public.orders
			for each row
			execute function private.set_updated_at();
	end if;

	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_order_lines_updated_at'
		  and tgrelid = 'public.order_lines'::regclass
	) then
		create trigger set_order_lines_updated_at
			before update on public.order_lines
			for each row
			execute function private.set_updated_at();
	end if;
end
$$;

create or replace function public.next_order_number(p_order_type text default 'Sales Order')
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
	seq_val bigint;
	prefix text;
begin
	if not private.has_any_role(array['superadmin', 'sales']::public.app_role[]) then
		raise exception 'Forbidden' using errcode = '42501';
	end if;

	seq_val := nextval('public.orders_number_seq');
	prefix := case when p_order_type = 'Quote' then 'QT-' else 'SO-' end;
	return prefix || lpad(seq_val::text, 5, '0');
end;
$$;

revoke all on function public.next_order_number(text) from public, anon;
grant execute on function public.next_order_number(text) to authenticated;

revoke all on public.orders, public.order_lines from public, anon;
grant select, insert, update, delete on public.orders, public.order_lines to authenticated;

alter table public.orders enable row level security;
alter table public.order_lines enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'orders' and policyname = 'orders_select_admin_or_sales'
	) then
		create policy orders_select_admin_or_sales
			on public.orders
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'orders' and policyname = 'orders_insert_admin_or_sales'
	) then
		create policy orders_insert_admin_or_sales
			on public.orders
			for insert
			to authenticated
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'orders' and policyname = 'orders_update_admin_or_sales'
	) then
		create policy orders_update_admin_or_sales
			on public.orders
			for update
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])))
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'orders' and policyname = 'orders_delete_admin_or_sales'
	) then
		create policy orders_delete_admin_or_sales
			on public.orders
			for delete
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_lines' and policyname = 'order_lines_select_admin_or_sales'
	) then
		create policy order_lines_select_admin_or_sales
			on public.order_lines
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_lines' and policyname = 'order_lines_insert_admin_or_sales'
	) then
		create policy order_lines_insert_admin_or_sales
			on public.order_lines
			for insert
			to authenticated
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_lines' and policyname = 'order_lines_update_admin_or_sales'
	) then
		create policy order_lines_update_admin_or_sales
			on public.order_lines
			for update
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])))
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'order_lines' and policyname = 'order_lines_delete_admin_or_sales'
	) then
		create policy order_lines_delete_admin_or_sales
			on public.order_lines
			for delete
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;
end
$$;
