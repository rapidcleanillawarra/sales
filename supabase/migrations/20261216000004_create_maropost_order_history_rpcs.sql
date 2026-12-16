create or replace function public.sync_maropost_order_history_batch(
	p_sync_id uuid,
	p_records jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	v_rec jsonb;
	v_line jsonb;
	v_mp_order_id text;
	v_username text;
	v_username_lower text;
	v_email text;
	v_status text;
	v_date_placed timestamptz;
	v_grand_total numeric(12,2);
	v_customer_id bigint;
	v_existing_id bigint;
	v_order_history_id bigint;
	v_line_idx integer;
	v_imported_count integer := 0;
	v_updated_count integer := 0;
	v_lines_upserted integer := 0;
	v_failed_items jsonb := '[]'::jsonb;
	v_now timestamptz := now();
	v_lines jsonb;
begin
	if not private.is_superadmin() then
		raise exception 'Forbidden' using errcode = '42501';
	end if;

	if p_records is null or jsonb_typeof(p_records) <> 'array' then
		return jsonb_build_object(
			'imported_count', 0,
			'updated_count', 0,
			'lines_upserted', 0,
			'failed_items', '[]'::jsonb
		);
	end if;

	for v_rec in select value from jsonb_array_elements(p_records)
	loop
		v_mp_order_id := nullif(trim(coalesce(v_rec->>'maropost_order_id', '')), '');
		v_username := coalesce(trim(coalesce(v_rec->>'customer_username', '')), '');
		v_username_lower := lower(v_username);
		v_email := nullif(trim(coalesce(v_rec->>'customer_email', '')), '');
		v_status := coalesce(nullif(trim(coalesce(v_rec->>'order_status', '')), ''), 'Dispatched');
		v_grand_total := coalesce((v_rec->>'grand_total')::numeric(12,2), 0.00);
		v_lines := case
			when jsonb_typeof(v_rec->'lines') = 'array' then v_rec->'lines'
			else '[]'::jsonb
		end;
		v_customer_id := null;
		v_existing_id := null;
		v_order_history_id := null;

		begin
			if v_mp_order_id is null then
				v_failed_items := v_failed_items || jsonb_build_array(
					jsonb_build_object(
						'maropost_order_id', null,
						'customer_username', nullif(v_username, ''),
						'reason', 'Missing Maropost OrderID.'
					)
				);
				continue;
			end if;

			v_date_placed := (v_rec->>'date_placed')::timestamptz;
			if v_date_placed is null then
				v_failed_items := v_failed_items || jsonb_build_array(
					jsonb_build_object(
						'maropost_order_id', v_mp_order_id,
						'customer_username', nullif(v_username, ''),
						'reason', 'Missing or invalid DatePlaced.'
					)
				);
				continue;
			end if;

			if v_username_lower <> '' then
				select id
				into v_customer_id
				from public.customers
				where lower(username) = v_username_lower
				limit 1;
			end if;

			select id
			into v_existing_id
			from public.maropost_order_history
			where maropost_order_id = v_mp_order_id
			limit 1;

			if v_existing_id is not null then
				update public.maropost_order_history
				set
					customer_id = v_customer_id,
					customer_username = v_username,
					customer_email = v_email,
					order_status = v_status,
					date_placed = v_date_placed,
					grand_total = v_grand_total,
					last_sync_id = p_sync_id,
					synced_at = v_now
				where id = v_existing_id;

				v_order_history_id := v_existing_id;
				v_updated_count := v_updated_count + 1;
			else
				insert into public.maropost_order_history (
					maropost_order_id,
					customer_id,
					customer_username,
					customer_email,
					order_status,
					date_placed,
					grand_total,
					last_sync_id,
					synced_at
				)
				values (
					v_mp_order_id,
					v_customer_id,
					v_username,
					v_email,
					v_status,
					v_date_placed,
					v_grand_total,
					p_sync_id,
					v_now
				)
				returning id into v_order_history_id;

				v_imported_count := v_imported_count + 1;
			end if;

			v_line_idx := 0;
			for v_line in select value from jsonb_array_elements(v_lines)
			loop
				insert into public.maropost_order_history_lines (
					order_history_id,
					line_index,
					maropost_order_id,
					customer_id,
					customer_username_lower,
					date_placed,
					sku,
					product_name,
					qty,
					unit_price,
					line_total
				)
				values (
					v_order_history_id,
					v_line_idx,
					v_mp_order_id,
					v_customer_id,
					v_username_lower,
					v_date_placed,
					left(trim(coalesce(v_line->>'sku', '')), 100),
					coalesce(v_line->>'product_name', ''),
					(v_line->>'qty')::numeric(12,3),
					greatest(coalesce((v_line->>'unit_price')::numeric(12,4), 0), 0),
					coalesce((v_line->>'line_total')::numeric(12,2), 0)
				)
				on conflict (order_history_id, line_index) do update set
					maropost_order_id = excluded.maropost_order_id,
					customer_id = excluded.customer_id,
					customer_username_lower = excluded.customer_username_lower,
					date_placed = excluded.date_placed,
					sku = excluded.sku,
					product_name = excluded.product_name,
					qty = excluded.qty,
					unit_price = excluded.unit_price,
					line_total = excluded.line_total;

				v_line_idx := v_line_idx + 1;
				v_lines_upserted := v_lines_upserted + 1;
			end loop;
		exception
			when others then
				v_failed_items := v_failed_items || jsonb_build_array(
					jsonb_build_object(
						'maropost_order_id', v_mp_order_id,
						'customer_username', nullif(v_username, ''),
						'reason', sqlerrm
					)
				);
		end;
	end loop;

	return jsonb_build_object(
		'imported_count', v_imported_count,
		'updated_count', v_updated_count,
		'lines_upserted', v_lines_upserted,
		'failed_items', v_failed_items
	);
end;
$$;

revoke all on function public.sync_maropost_order_history_batch(uuid, jsonb) from public, anon;
grant execute on function public.sync_maropost_order_history_batch(uuid, jsonb) to authenticated;

create or replace function public.get_order_history_sync_stats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	v_order_count bigint := 0;
	v_line_count bigint := 0;
	v_distinct_customer_count bigint := 0;
	v_distinct_sku_count bigint := 0;
	v_earliest_order_date timestamptz;
	v_latest_order_date timestamptz;
begin
	if not private.is_superadmin() then
		raise exception 'Forbidden' using errcode = '42501';
	end if;

	select
		count(*),
		count(distinct nullif(customer_username_lower, '')),
		min(date_placed),
		max(date_placed)
	into
		v_order_count,
		v_distinct_customer_count,
		v_earliest_order_date,
		v_latest_order_date
	from public.maropost_order_history;

	select
		count(*),
		count(distinct sku_lower)
	into
		v_line_count,
		v_distinct_sku_count
	from public.maropost_order_history_lines;

	return jsonb_build_object(
		'order_count', coalesce(v_order_count, 0),
		'line_count', coalesce(v_line_count, 0),
		'distinct_customer_count', coalesce(v_distinct_customer_count, 0),
		'distinct_sku_count', coalesce(v_distinct_sku_count, 0),
		'earliest_order_date', v_earliest_order_date,
		'latest_order_date', v_latest_order_date
	);
end;
$$;

revoke all on function public.get_order_history_sync_stats() from public, anon;
grant execute on function public.get_order_history_sync_stats() to authenticated;

create or replace function public.get_order_product_suggestions(
	p_mode text default 'top',
	p_customer_id bigint default null,
	p_customer_username text default null,
	p_limit integer default 15
)
returns table (
	id bigint,
	sku text,
	model text,
	default_price numeric(12,4),
	default_purchase_price numeric(12,4),
	tax_free boolean,
	image_url text,
	order_count integer,
	total_qty numeric(12,3),
	last_ordered_at timestamptz,
	last_unit_price numeric(12,4),
	last_qty numeric(12,3)
)
language plpgsql
security definer
set search_path = ''
as $$
declare
	v_limit integer := greatest(1, least(coalesce(p_limit, 15), 25));
	v_mode text := case when lower(coalesce(p_mode, 'top')) = 'recent' then 'recent' else 'top' end;
	v_username_lower text := lower(trim(coalesce(p_customer_username, '')));
begin
	if not private.has_any_role(array['superadmin', 'sales']::public.app_role[]) then
		raise exception 'Forbidden' using errcode = '42501';
	end if;

	return query
	select
		p.id,
		p.sku,
		p.model,
		p.default_price,
		p.default_purchase_price,
		p.tax_free,
		p.image_url,
		count(distinct l.order_history_id)::integer as order_count,
		coalesce(sum(l.qty), 0)::numeric(12,3) as total_qty,
		max(l.date_placed) as last_ordered_at,
		(array_agg(l.unit_price order by l.date_placed desc, l.id desc))[1]::numeric(12,4) as last_unit_price,
		(array_agg(l.qty order by l.date_placed desc, l.id desc))[1]::numeric(12,3) as last_qty
	from public.maropost_order_history_lines l
	inner join public.products p
		on p.is_active = true
		and lower(trim(p.sku)) = l.sku_lower
	where (
		(p_customer_id is null and v_username_lower = '')
		or (p_customer_id is not null and l.customer_id = p_customer_id)
		or (v_username_lower <> '' and l.customer_username_lower = v_username_lower)
	)
	group by
		p.id,
		p.sku,
		p.model,
		p.default_price,
		p.default_purchase_price,
		p.tax_free,
		p.image_url
	order by
		case when v_mode = 'recent' then max(l.date_placed) end desc nulls last,
		case when v_mode = 'top' then count(distinct l.order_history_id) end desc nulls last,
		case when v_mode = 'top' then coalesce(sum(l.qty), 0) end desc nulls last,
		max(l.date_placed) desc nulls last,
		count(distinct l.order_history_id) desc,
		p.sku asc
	limit v_limit;
end;
$$;

revoke all on function public.get_order_product_suggestions(text, bigint, text, integer) from public, anon;
grant execute on function public.get_order_product_suggestions(text, bigint, text, integer) to authenticated;
