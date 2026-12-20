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
stable
security invoker
set search_path = public
as $$
declare
	v_limit integer := greatest(1, least(coalesce(p_limit, 15), 50));
	v_mode text := case when lower(coalesce(p_mode, 'top')) = 'recent' then 'recent' else 'top' end;
	v_username_lower text := lower(trim(coalesce(p_customer_username, '')));
begin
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
grant execute on function public.get_order_product_suggestions(text, bigint, text, integer) to authenticated, service_role;
