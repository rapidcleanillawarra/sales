create table if not exists public.shipping_options (
	id bigint generated always as identity primary key,
	name text not null,
	description text,
	pricing_mode text not null default 'flat',
	default_cost numeric(12,2) not null default 0.00,
	tax_free boolean not null default false,
	is_active boolean not null default true,
	is_default boolean not null default false,
	sort_order integer not null default 0,
	created_by uuid references auth.users(id) on delete set null,
	updated_by uuid references auth.users(id) on delete set null,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	constraint shipping_options_name_non_blank check (char_length(trim(name)) > 0 and char_length(name) <= 100),
	constraint shipping_options_description_length check (description is null or char_length(description) <= 300),
	constraint shipping_options_pricing_mode_check check (pricing_mode in ('flat', 'subtotal_tiers', 'manual')),
	constraint shipping_options_default_cost_non_negative check (default_cost >= 0),
	constraint shipping_options_sort_order_non_negative check (sort_order >= 0),
	constraint shipping_options_default_must_be_active check (not is_default or is_active)
);

create table if not exists public.shipping_option_tiers (
	id bigint generated always as identity primary key,
	shipping_option_id bigint not null references public.shipping_options(id) on delete cascade,
	min_subtotal numeric(12,2) not null default 0.00,
	max_subtotal numeric(12,2),
	shipping_cost numeric(12,2) not null default 0.00,
	sort_order integer not null default 0,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	constraint shipping_option_tiers_min_non_negative check (min_subtotal >= 0),
	constraint shipping_option_tiers_max_gte_min check (max_subtotal is null or max_subtotal >= min_subtotal),
	constraint shipping_option_tiers_cost_non_negative check (shipping_cost >= 0),
	constraint shipping_option_tiers_sort_order_non_negative check (sort_order >= 0)
);

create unique index if not exists shipping_options_name_lower_uidx
	on public.shipping_options (lower(trim(name)));

create unique index if not exists shipping_options_single_default_uidx
	on public.shipping_options (is_default)
	where is_default = true;

create index if not exists shipping_options_active_sort_idx
	on public.shipping_options (is_active, sort_order, id);

create index if not exists shipping_options_created_by_idx
	on public.shipping_options (created_by);

create index if not exists shipping_options_updated_by_idx
	on public.shipping_options (updated_by);

create index if not exists shipping_option_tiers_option_sort_idx
	on public.shipping_option_tiers (shipping_option_id, min_subtotal, sort_order, id);

create index if not exists orders_shipping_option_idx
	on public.orders (shipping_option);

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_shipping_options_updated_at'
		  and tgrelid = 'public.shipping_options'::regclass
	) then
		create trigger set_shipping_options_updated_at
			before update on public.shipping_options
			for each row
			execute function private.set_updated_at();
	end if;

	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_shipping_option_tiers_updated_at'
		  and tgrelid = 'public.shipping_option_tiers'::regclass
	) then
		create trigger set_shipping_option_tiers_updated_at
			before update on public.shipping_option_tiers
			for each row
			execute function private.set_updated_at();
	end if;
end
$$;

revoke all on public.shipping_options, public.shipping_option_tiers from public, anon;
grant select, insert, update, delete on public.shipping_options, public.shipping_option_tiers to authenticated;

alter table public.shipping_options enable row level security;
alter table public.shipping_option_tiers enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'shipping_options' and policyname = 'shipping_options_select_admin_or_sales'
	) then
		create policy shipping_options_select_admin_or_sales
			on public.shipping_options
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'shipping_options' and policyname = 'shipping_options_insert_superadmin'
	) then
		create policy shipping_options_insert_superadmin
			on public.shipping_options
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'shipping_options' and policyname = 'shipping_options_update_superadmin'
	) then
		create policy shipping_options_update_superadmin
			on public.shipping_options
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'shipping_options' and policyname = 'shipping_options_delete_superadmin'
	) then
		create policy shipping_options_delete_superadmin
			on public.shipping_options
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'shipping_option_tiers' and policyname = 'shipping_option_tiers_select_admin_or_sales'
	) then
		create policy shipping_option_tiers_select_admin_or_sales
			on public.shipping_option_tiers
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'shipping_option_tiers' and policyname = 'shipping_option_tiers_insert_superadmin'
	) then
		create policy shipping_option_tiers_insert_superadmin
			on public.shipping_option_tiers
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'shipping_option_tiers' and policyname = 'shipping_option_tiers_update_superadmin'
	) then
		create policy shipping_option_tiers_update_superadmin
			on public.shipping_option_tiers
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'shipping_option_tiers' and policyname = 'shipping_option_tiers_delete_superadmin'
	) then
		create policy shipping_option_tiers_delete_superadmin
			on public.shipping_option_tiers
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;
end
$$;

create or replace function public.set_default_shipping_option(p_option_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
	v_is_active boolean;
begin
	if not private.is_superadmin() then
		raise exception 'Forbidden' using errcode = '42501';
	end if;

	select so.is_active
	into v_is_active
	from public.shipping_options so
	where so.id = p_option_id;

	if not found then
		raise exception 'Shipping option not found.' using errcode = 'P0002';
	end if;

	if not v_is_active then
		raise exception 'Only an active shipping option can be set as default.' using errcode = '22023';
	end if;

	update public.shipping_options
	set is_default = false,
		updated_by = (select auth.uid())
	where is_default = true
	  and id <> p_option_id;

	update public.shipping_options
	set is_default = true,
		updated_by = (select auth.uid())
	where id = p_option_id;
end;
$$;

revoke all on function public.set_default_shipping_option(bigint) from public, anon;
grant execute on function public.set_default_shipping_option(bigint) to authenticated;

create or replace function public.get_shipping_option_order_counts()
returns table (shipping_option text, order_count bigint)
language plpgsql
security definer
set search_path = ''
as $$
begin
	if not private.has_any_role(array['superadmin', 'sales']::public.app_role[]) then
		raise exception 'Forbidden' using errcode = '42501';
	end if;

	return query
	select o.shipping_option, count(*)::bigint as order_count
	from public.orders o
	group by o.shipping_option;
end;
$$;

revoke all on function public.get_shipping_option_order_counts() from public, anon;
grant execute on function public.get_shipping_option_order_counts() to authenticated;

do $$
declare
	v_has_default boolean;
	v_north_id bigint;
	v_south_id bigint;
	v_west_id bigint;
	v_local_id bigint;
	v_special_id bigint;
begin
	select exists (
		select 1 from public.shipping_options where is_default = true
	) into v_has_default;

	insert into public.shipping_options (name, description, pricing_mode, default_cost, tax_free, is_active, is_default, sort_order)
	values ('North', 'North delivery zone — calculated on product subtotal', 'subtotal_tiers', 0.00, false, true, not v_has_default, 10)
	on conflict ((lower(trim(name)))) do nothing;

	insert into public.shipping_options (name, description, pricing_mode, default_cost, tax_free, is_active, is_default, sort_order)
	values ('South', 'South delivery zone — calculated on product subtotal', 'subtotal_tiers', 0.00, false, true, false, 20)
	on conflict ((lower(trim(name)))) do nothing;

	insert into public.shipping_options (name, description, pricing_mode, default_cost, tax_free, is_active, is_default, sort_order)
	values ('West', 'West delivery zone — calculated on product subtotal', 'subtotal_tiers', 0.00, false, true, false, 30)
	on conflict ((lower(trim(name)))) do nothing;

	insert into public.shipping_options (name, description, pricing_mode, default_cost, tax_free, is_active, is_default, sort_order)
	values ('Local', 'Local delivery — calculated on product subtotal', 'subtotal_tiers', 0.00, false, true, false, 40)
	on conflict ((lower(trim(name)))) do nothing;

	insert into public.shipping_options (name, description, pricing_mode, default_cost, tax_free, is_active, is_default, sort_order)
	values ('Special Shipping', 'Custom shipping rate adjusted manually per order', 'manual', 0.00, false, true, false, 50)
	on conflict ((lower(trim(name)))) do nothing;

	select id into v_north_id from public.shipping_options where lower(trim(name)) = 'north';
	select id into v_south_id from public.shipping_options where lower(trim(name)) = 'south';
	select id into v_west_id from public.shipping_options where lower(trim(name)) = 'west';
	select id into v_local_id from public.shipping_options where lower(trim(name)) = 'local';
	select id into v_special_id from public.shipping_options where lower(trim(name)) = 'special shipping';

	if v_north_id is not null and not exists (select 1 from public.shipping_option_tiers where shipping_option_id = v_north_id) then
		insert into public.shipping_option_tiers (shipping_option_id, min_subtotal, max_subtotal, shipping_cost, sort_order)
		values
			(v_north_id, 0.00, 199.99, 50.00, 0),
			(v_north_id, 200.00, null, 13.20, 1);
	end if;

	if v_south_id is not null and not exists (select 1 from public.shipping_option_tiers where shipping_option_id = v_south_id) then
		insert into public.shipping_option_tiers (shipping_option_id, min_subtotal, max_subtotal, shipping_cost, sort_order)
		values
			(v_south_id, 0.00, 199.99, 50.00, 0),
			(v_south_id, 200.00, null, 13.20, 1);
	end if;

	if v_west_id is not null and not exists (select 1 from public.shipping_option_tiers where shipping_option_id = v_west_id) then
		insert into public.shipping_option_tiers (shipping_option_id, min_subtotal, max_subtotal, shipping_cost, sort_order)
		values
			(v_west_id, 0.00, 199.99, 50.00, 0),
			(v_west_id, 200.00, null, 13.20, 1);
	end if;

	if v_local_id is not null and not exists (select 1 from public.shipping_option_tiers where shipping_option_id = v_local_id) then
		insert into public.shipping_option_tiers (shipping_option_id, min_subtotal, max_subtotal, shipping_cost, sort_order)
		values
			(v_local_id, 0.00, 149.99, 30.00, 0),
			(v_local_id, 150.00, null, 6.60, 1);
	end if;
end
$$;
