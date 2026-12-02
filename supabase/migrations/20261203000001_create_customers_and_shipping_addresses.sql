create table if not exists public.customers (
	id bigint generated always as identity primary key,
	username text not null,
	has_password boolean not null default false,
	company text,
	first_name text,
	middle_name text,
	last_name text,
	email text not null,
	secondary_emails text,
	phone text,
	fax text,
	abn_acn text,
	user_group text not null default 'List Price',
	account_manager_id uuid references public.profiles(id) on delete set null,
	internal_note text,
	billing_street_address text,
	billing_street_address_2 text,
	billing_country text not null default 'Australia',
	billing_postal_code text,
	billing_suburb_city text,
	billing_state text,
	default_shipping_address_id bigint,
	default_document_template text not null default 'Default',
	default_invoice_terms text not null default 'Due On Invoice',
	default_discount_percentage numeric(5,2) not null default 0.00,
	created_by uuid references auth.users(id) on delete set null,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	constraint customers_username_non_blank check (char_length(trim(username)) > 0 and char_length(username) <= 50),
	constraint customers_email_non_blank check (char_length(trim(email)) > 0 and char_length(email) <= 250),
	constraint customers_default_discount_range check (default_discount_percentage >= 0 and default_discount_percentage <= 100)
);

create table if not exists public.customer_shipping_addresses (
	id bigint generated always as identity primary key,
	customer_id bigint not null references public.customers(id) on delete cascade,
	title text not null,
	contact_name text not null,
	street_address text,
	street_address_2 text,
	suburb_city text,
	state text,
	postal_code text,
	country text not null default 'Australia',
	phone text,
	fax text,
	status text not null default 'active',
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	constraint customer_shipping_addresses_title_non_blank check (char_length(trim(title)) > 0 and char_length(title) <= 100),
	constraint customer_shipping_addresses_contact_name_non_blank check (char_length(trim(contact_name)) > 0 and char_length(contact_name) <= 100),
	constraint customer_shipping_addresses_status_check check (status in ('active', 'inactive'))
);

do $$
begin
	if not exists (
		select 1
		from pg_constraint
		where conname = 'customers_default_shipping_address_id_fkey'
		  and conrelid = 'public.customers'::regclass
	) then
		alter table public.customers
			add constraint customers_default_shipping_address_id_fkey
			foreign key (default_shipping_address_id)
			references public.customer_shipping_addresses(id)
			on delete set null;
	end if;
end
$$;

create table if not exists private.customer_passwords (
	customer_id bigint primary key references public.customers(id) on delete cascade,
	password_hash text not null,
	updated_at timestamptz not null default now(),
	constraint customer_passwords_hash_non_blank check (char_length(trim(password_hash)) > 0)
);

alter table private.customer_passwords enable row level security;
revoke all on private.customer_passwords from public, anon, authenticated;

create unique index if not exists customers_username_lower_uidx on public.customers (lower(username));
create index if not exists customers_email_lower_idx on public.customers (lower(email));
create index if not exists customers_account_manager_id_idx on public.customers (account_manager_id);
create index if not exists customers_default_shipping_address_id_idx on public.customers (default_shipping_address_id);
create index if not exists customers_created_by_idx on public.customers (created_by);
create index if not exists customers_created_at_idx on public.customers (created_at desc);
create index if not exists customer_shipping_addresses_customer_id_idx on public.customer_shipping_addresses (customer_id);

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_customers_updated_at'
		  and tgrelid = 'public.customers'::regclass
	) then
		create trigger set_customers_updated_at
			before update on public.customers
			for each row
			execute function private.set_updated_at();
	end if;

	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_customer_shipping_addresses_updated_at'
		  and tgrelid = 'public.customer_shipping_addresses'::regclass
	) then
		create trigger set_customer_shipping_addresses_updated_at
			before update on public.customer_shipping_addresses
			for each row
			execute function private.set_updated_at();
	end if;

	if not exists (
		select 1 from pg_trigger
		where tgname = 'set_customer_passwords_updated_at'
		  and tgrelid = 'private.customer_passwords'::regclass
	) then
		create trigger set_customer_passwords_updated_at
			before update on private.customer_passwords
			for each row
			execute function private.set_updated_at();
	end if;
end
$$;

create or replace function private.validate_customer_default_shipping_address()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
	if new.default_shipping_address_id is not null then
		if not exists (
			select 1
			from public.customer_shipping_addresses
			where id = new.default_shipping_address_id
			  and customer_id = new.id
		) then
			raise exception 'Default shipping address must belong to the same customer.';
		end if;
	end if;

	return new;
end;
$$;

do $$
begin
	if not exists (
		select 1 from pg_trigger
		where tgname = 'validate_customer_default_shipping_address_trg'
		  and tgrelid = 'public.customers'::regclass
	) then
		create trigger validate_customer_default_shipping_address_trg
			before insert or update of default_shipping_address_id on public.customers
			for each row
			execute function private.validate_customer_default_shipping_address();
	end if;
end
$$;

create or replace function private.is_staff_profile(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
	select exists (
		select 1
		from public.user_roles
		where user_id = target_user_id
	);
$$;

revoke all on function private.is_staff_profile(uuid) from public, anon;
grant execute on function private.is_staff_profile(uuid) to authenticated;

do $$
begin
	if exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_select_own_or_superadmin'
	) then
		drop policy profiles_select_own_or_superadmin on public.profiles;
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_select_own_staff_or_superadmin'
	) then
		create policy profiles_select_own_staff_or_superadmin
			on public.profiles
			for select
			to authenticated
			using (
				(select auth.uid()) = id
				or (select private.is_superadmin())
				or (
					(select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
					and (select private.is_staff_profile(id))
				)
			);
	end if;
end
$$;

create or replace function public.list_account_managers()
returns table (
	id uuid,
	email text,
	full_name text,
	role public.app_role
)
language sql
stable
security definer
set search_path = ''
as $$
	select p.id, p.email, p.full_name, r.role
	from public.profiles p
	join public.user_roles r on r.user_id = p.id
	where private.has_any_role(array['superadmin', 'sales']::public.app_role[])
	order by coalesce(nullif(trim(p.full_name), ''), p.email) asc;
$$;

revoke all on function public.list_account_managers() from public, anon;
grant execute on function public.list_account_managers() to authenticated;

create or replace function public.set_customer_password_hash(p_customer_id bigint, p_password_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
	if not private.has_any_role(array['superadmin', 'sales']::public.app_role[]) then
		raise exception 'Forbidden' using errcode = '42501';
	end if;

	if p_password_hash is null or char_length(trim(p_password_hash)) = 0 then
		raise exception 'Password hash cannot be empty.' using errcode = '22023';
	end if;

	perform 1 from public.customers where id = p_customer_id;
	if not found then
		raise exception 'Customer not found.' using errcode = 'P0002';
	end if;

	insert into private.customer_passwords (customer_id, password_hash)
	values (p_customer_id, p_password_hash)
	on conflict (customer_id) do update
	set
		password_hash = excluded.password_hash,
		updated_at = now();

	update public.customers
	set has_password = true
	where id = p_customer_id;
end;
$$;

revoke all on function public.set_customer_password_hash(bigint, text) from public, anon;
grant execute on function public.set_customer_password_hash(bigint, text) to authenticated;

revoke all on public.customers, public.customer_shipping_addresses from public, anon;
grant select, insert, update, delete on public.customers, public.customer_shipping_addresses to authenticated;

alter table public.customers enable row level security;
alter table public.customer_shipping_addresses enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customers' and policyname = 'customers_select_admin_or_sales'
	) then
		create policy customers_select_admin_or_sales
			on public.customers
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customers' and policyname = 'customers_insert_admin_or_sales'
	) then
		create policy customers_insert_admin_or_sales
			on public.customers
			for insert
			to authenticated
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customers' and policyname = 'customers_update_admin_or_sales'
	) then
		create policy customers_update_admin_or_sales
			on public.customers
			for update
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])))
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customers' and policyname = 'customers_delete_admin_or_sales'
	) then
		create policy customers_delete_admin_or_sales
			on public.customers
			for delete
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_shipping_addresses' and policyname = 'customer_shipping_addresses_select_admin_or_sales'
	) then
		create policy customer_shipping_addresses_select_admin_or_sales
			on public.customer_shipping_addresses
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_shipping_addresses' and policyname = 'customer_shipping_addresses_insert_admin_or_sales'
	) then
		create policy customer_shipping_addresses_insert_admin_or_sales
			on public.customer_shipping_addresses
			for insert
			to authenticated
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_shipping_addresses' and policyname = 'customer_shipping_addresses_update_admin_or_sales'
	) then
		create policy customer_shipping_addresses_update_admin_or_sales
			on public.customer_shipping_addresses
			for update
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])))
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_shipping_addresses' and policyname = 'customer_shipping_addresses_delete_admin_or_sales'
	) then
		create policy customer_shipping_addresses_delete_admin_or_sales
			on public.customer_shipping_addresses
			for delete
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;
end
$$;
