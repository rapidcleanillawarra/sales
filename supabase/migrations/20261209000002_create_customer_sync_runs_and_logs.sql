create table if not exists public.customer_sync_runs (
	id uuid primary key default gen_random_uuid(),
	started_by uuid references auth.users(id) on delete set null,
	status text not null default 'running',
	pages_fetched integer not null default 0,
	customers_fetched integer not null default 0,
	customers_imported integer not null default 0,
	customers_updated integer not null default 0,
	customers_skipped integer not null default 0,
	customers_failed integer not null default 0,
	customers_deactivated integer not null default 0,
	error_message text,
	started_at timestamptz not null default now(),
	finished_at timestamptz,
	constraint customer_sync_runs_status_check check (status in ('running', 'completed', 'cancelled', 'failed')),
	constraint customer_sync_runs_pages_non_negative check (pages_fetched >= 0),
	constraint customer_sync_runs_fetched_non_negative check (customers_fetched >= 0),
	constraint customer_sync_runs_imported_non_negative check (customers_imported >= 0),
	constraint customer_sync_runs_updated_non_negative check (customers_updated >= 0),
	constraint customer_sync_runs_skipped_non_negative check (customers_skipped >= 0),
	constraint customer_sync_runs_failed_non_negative check (customers_failed >= 0),
	constraint customer_sync_runs_deactivated_non_negative check (customers_deactivated >= 0)
);

create index if not exists customer_sync_runs_started_at_idx
	on public.customer_sync_runs (started_at desc);

create index if not exists customer_sync_runs_started_by_idx
	on public.customer_sync_runs (started_by);

create table if not exists public.customer_sync_logs (
	id bigint generated always as identity primary key,
	sync_run_id uuid not null references public.customer_sync_runs(id) on delete cascade,
	level text not null,
	page integer,
	username text,
	maropost_customer_id text,
	message text not null,
	created_at timestamptz not null default now(),
	constraint customer_sync_logs_level_check check (level in ('info', 'warning', 'error')),
	constraint customer_sync_logs_message_non_blank check (char_length(trim(message)) > 0)
);

create index if not exists customer_sync_logs_run_id_idx
	on public.customer_sync_logs (sync_run_id, id asc);

create index if not exists customer_sync_logs_run_level_idx
	on public.customer_sync_logs (sync_run_id, level, id asc);

alter table public.customers
	add column if not exists last_sync_id uuid references public.customer_sync_runs(id) on delete set null;

create index if not exists customers_last_sync_id_linked_active_idx
	on public.customers (last_sync_id)
	where maropost_linked = true and is_active = true;

revoke all on public.customer_sync_runs, public.customer_sync_logs from public, anon;
grant select, insert, update, delete on public.customer_sync_runs, public.customer_sync_logs to authenticated;

alter table public.customer_sync_runs enable row level security;
alter table public.customer_sync_logs enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_sync_runs' and policyname = 'customer_sync_runs_select_superadmin'
	) then
		create policy customer_sync_runs_select_superadmin
			on public.customer_sync_runs
			for select
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_sync_runs' and policyname = 'customer_sync_runs_insert_superadmin'
	) then
		create policy customer_sync_runs_insert_superadmin
			on public.customer_sync_runs
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_sync_runs' and policyname = 'customer_sync_runs_update_superadmin'
	) then
		create policy customer_sync_runs_update_superadmin
			on public.customer_sync_runs
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_sync_runs' and policyname = 'customer_sync_runs_delete_superadmin'
	) then
		create policy customer_sync_runs_delete_superadmin
			on public.customer_sync_runs
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_sync_logs' and policyname = 'customer_sync_logs_select_superadmin'
	) then
		create policy customer_sync_logs_select_superadmin
			on public.customer_sync_logs
			for select
			to authenticated
			using ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_sync_logs' and policyname = 'customer_sync_logs_insert_superadmin'
	) then
		create policy customer_sync_logs_insert_superadmin
			on public.customer_sync_logs
			for insert
			to authenticated
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_sync_logs' and policyname = 'customer_sync_logs_update_superadmin'
	) then
		create policy customer_sync_logs_update_superadmin
			on public.customer_sync_logs
			for update
			to authenticated
			using ((select private.is_superadmin()))
			with check ((select private.is_superadmin()));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public' and tablename = 'customer_sync_logs' and policyname = 'customer_sync_logs_delete_superadmin'
	) then
		create policy customer_sync_logs_delete_superadmin
			on public.customer_sync_logs
			for delete
			to authenticated
			using ((select private.is_superadmin()));
	end if;
end
$$;

create or replace function public.sync_maropost_customers_batch(
	p_sync_id uuid,
	p_user_id uuid,
	p_records jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	v_rec jsonb;
	v_shipping jsonb;
	v_username text;
	v_maropost_id text;
	v_email text;
	v_existing_id bigint;
	v_existing_shipping_id bigint;
	v_conflict_id bigint;
	v_customer_id bigint;
	v_new_shipping_id bigint;
	v_imported_count integer := 0;
	v_updated_count integer := 0;
	v_failed_items jsonb := '[]'::jsonb;
	v_now timestamptz := now();
begin
	if not private.is_superadmin() then
		raise exception 'Forbidden' using errcode = '42501';
	end if;

	if p_records is null or jsonb_typeof(p_records) <> 'array' then
		return jsonb_build_object(
			'imported_count', 0,
			'updated_count', 0,
			'failed_items', '[]'::jsonb
		);
	end if;

	for v_rec in select value from jsonb_array_elements(p_records)
	loop
		v_username := nullif(trim(coalesce(v_rec->>'username', '')), '');
		v_maropost_id := nullif(trim(coalesce(v_rec->>'maropost_customer_id', '')), '');
		v_email := nullif(trim(coalesce(v_rec->>'email', '')), '');
		v_existing_id := null;
		v_existing_shipping_id := null;
		v_conflict_id := null;
		v_customer_id := null;
		v_new_shipping_id := null;
		v_shipping := case
			when jsonb_typeof(v_rec->'shipping') = 'object' then v_rec->'shipping'
			else null
		end;

		begin
			if v_username is null or v_email is null then
				v_failed_items := v_failed_items || jsonb_build_array(
					jsonb_build_object(
						'username', v_username,
						'maropost_customer_id', v_maropost_id,
						'reason', 'Missing required username or email.'
					)
				);
				continue;
			end if;

			if v_maropost_id is not null then
				select id, default_shipping_address_id
				into v_existing_id, v_existing_shipping_id
				from public.customers
				where maropost_customer_id = v_maropost_id
				limit 1;
			end if;

			if v_existing_id is null then
				select id, default_shipping_address_id
				into v_existing_id, v_existing_shipping_id
				from public.customers
				where lower(username) = lower(v_username)
				limit 1;
			end if;

			if v_existing_id is not null then
				select id
				into v_conflict_id
				from public.customers
				where id <> v_existing_id
				  and lower(username) = lower(v_username)
				limit 1;

				if v_conflict_id is not null then
					v_failed_items := v_failed_items || jsonb_build_array(
						jsonb_build_object(
							'username', v_username,
							'maropost_customer_id', v_maropost_id,
							'reason', 'Username "@' || v_username || '" conflicts with another local customer.'
						)
					);
					continue;
				end if;

				update public.customers
				set
					username = v_username,
					company = nullif(v_rec->>'company', ''),
					first_name = nullif(v_rec->>'first_name', ''),
					last_name = nullif(v_rec->>'last_name', ''),
					email = v_email,
					secondary_emails = nullif(v_rec->>'secondary_emails', ''),
					phone = nullif(v_rec->>'phone', ''),
					fax = nullif(v_rec->>'fax', ''),
					abn_acn = nullif(v_rec->>'abn_acn', ''),
					user_group = coalesce(nullif(v_rec->>'user_group', ''), 'List Price'),
					internal_note = nullif(v_rec->>'internal_note', ''),
					billing_street_address = nullif(v_rec->>'billing_street_address', ''),
					billing_street_address_2 = nullif(v_rec->>'billing_street_address_2', ''),
					billing_country = coalesce(nullif(v_rec->>'billing_country', ''), 'Australia'),
					billing_postal_code = nullif(v_rec->>'billing_postal_code', ''),
					billing_suburb_city = nullif(v_rec->>'billing_suburb_city', ''),
					billing_state = nullif(v_rec->>'billing_state', ''),
					default_document_template = coalesce(nullif(v_rec->>'default_document_template', ''), 'Default'),
					default_invoice_terms = coalesce(nullif(v_rec->>'default_invoice_terms', ''), 'Due On Invoice'),
					default_discount_percentage = coalesce((v_rec->>'default_discount_percentage')::numeric(5,2), 0.00),
					is_active = coalesce((v_rec->>'is_active')::boolean, true),
					maropost_customer_id = coalesce(v_maropost_id, maropost_customer_id),
					maropost_linked = true,
					maropost_sync_status = 'synced',
					maropost_last_synced_at = v_now,
					maropost_sync_error = null,
					last_sync_id = p_sync_id
				where id = v_existing_id;

				v_customer_id := v_existing_id;
				v_updated_count := v_updated_count + 1;
			else
				insert into public.customers (
					username,
					company,
					first_name,
					last_name,
					email,
					secondary_emails,
					phone,
					fax,
					abn_acn,
					user_group,
					internal_note,
					billing_street_address,
					billing_street_address_2,
					billing_country,
					billing_postal_code,
					billing_suburb_city,
					billing_state,
					default_shipping_address_id,
					default_document_template,
					default_invoice_terms,
					default_discount_percentage,
					is_active,
					maropost_customer_id,
					maropost_linked,
					maropost_sync_status,
					maropost_last_synced_at,
					maropost_sync_error,
					last_sync_id,
					created_by
				)
				values (
					v_username,
					nullif(v_rec->>'company', ''),
					nullif(v_rec->>'first_name', ''),
					nullif(v_rec->>'last_name', ''),
					v_email,
					nullif(v_rec->>'secondary_emails', ''),
					nullif(v_rec->>'phone', ''),
					nullif(v_rec->>'fax', ''),
					nullif(v_rec->>'abn_acn', ''),
					coalesce(nullif(v_rec->>'user_group', ''), 'List Price'),
					nullif(v_rec->>'internal_note', ''),
					nullif(v_rec->>'billing_street_address', ''),
					nullif(v_rec->>'billing_street_address_2', ''),
					coalesce(nullif(v_rec->>'billing_country', ''), 'Australia'),
					nullif(v_rec->>'billing_postal_code', ''),
					nullif(v_rec->>'billing_suburb_city', ''),
					nullif(v_rec->>'billing_state', ''),
					null,
					coalesce(nullif(v_rec->>'default_document_template', ''), 'Default'),
					coalesce(nullif(v_rec->>'default_invoice_terms', ''), 'Due On Invoice'),
					coalesce((v_rec->>'default_discount_percentage')::numeric(5,2), 0.00),
					coalesce((v_rec->>'is_active')::boolean, true),
					v_maropost_id,
					true,
					'synced',
					v_now,
					null,
					p_sync_id,
					p_user_id
				)
				returning id into v_customer_id;

				v_imported_count := v_imported_count + 1;
			end if;

			if v_shipping is not null and v_customer_id is not null then
				if v_existing_shipping_id is not null then
					update public.customer_shipping_addresses
					set
						title = coalesce(nullif(v_shipping->>'title', ''), 'Primary Shipping'),
						contact_name = coalesce(nullif(v_shipping->>'contact_name', ''), v_username),
						street_address = nullif(v_shipping->>'street_address', ''),
						street_address_2 = nullif(v_shipping->>'street_address_2', ''),
						suburb_city = nullif(v_shipping->>'suburb_city', ''),
						state = nullif(v_shipping->>'state', ''),
						postal_code = nullif(v_shipping->>'postal_code', ''),
						country = coalesce(nullif(v_shipping->>'country', ''), 'Australia'),
						phone = nullif(v_shipping->>'phone', ''),
						fax = nullif(v_shipping->>'fax', ''),
						status = 'active'
					where id = v_existing_shipping_id
					  and customer_id = v_customer_id;

					if not found then
						v_existing_shipping_id := null;
					end if;
				end if;

				if v_existing_shipping_id is null then
					insert into public.customer_shipping_addresses (
						customer_id,
						title,
						contact_name,
						street_address,
						street_address_2,
						suburb_city,
						state,
						postal_code,
						country,
						phone,
						fax,
						status
					)
					values (
						v_customer_id,
						coalesce(nullif(v_shipping->>'title', ''), 'Primary Shipping'),
						coalesce(nullif(v_shipping->>'contact_name', ''), v_username),
						nullif(v_shipping->>'street_address', ''),
						nullif(v_shipping->>'street_address_2', ''),
						nullif(v_shipping->>'suburb_city', ''),
						nullif(v_shipping->>'state', ''),
						nullif(v_shipping->>'postal_code', ''),
						coalesce(nullif(v_shipping->>'country', ''), 'Australia'),
						nullif(v_shipping->>'phone', ''),
						nullif(v_shipping->>'fax', ''),
						'active'
					)
					returning id into v_new_shipping_id;

					update public.customers
					set default_shipping_address_id = v_new_shipping_id
					where id = v_customer_id;
				end if;
			end if;
		exception
			when others then
				v_failed_items := v_failed_items || jsonb_build_array(
					jsonb_build_object(
						'username', v_username,
						'maropost_customer_id', v_maropost_id,
						'reason', sqlerrm
					)
				);
		end;
	end loop;

	return jsonb_build_object(
		'imported_count', v_imported_count,
		'updated_count', v_updated_count,
		'failed_items', v_failed_items
	);
end;
$$;

revoke all on function public.sync_maropost_customers_batch(uuid, uuid, jsonb) from public, anon;
grant execute on function public.sync_maropost_customers_batch(uuid, uuid, jsonb) to authenticated;
