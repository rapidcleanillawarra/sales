alter table public.orders
	drop constraint if exists orders_status_check;

alter table public.orders
	add constraint orders_status_check
	check (
		status in (
			'For Review',
			'Under Review',
			'Quote Ready',
			'Backorder',
			'New',
			'Pending',
			'Approved',
			'Pick',
			'Pack',
			'Dispatched',
			'Completed',
			'Cancelled'
		)
	);

alter table public.orders
	add column if not exists parent_order_id bigint references public.orders(id) on delete set null,
	add column if not exists maropost_order_id text,
	add column if not exists maropost_synced_at timestamptz,
	add column if not exists maropost_sync_error text,
	add column if not exists maropost_payload jsonb,
	add column if not exists maropost_response jsonb;

create index if not exists orders_parent_order_id_idx
	on public.orders (parent_order_id)
	where parent_order_id is not null;

create unique index if not exists orders_maropost_order_id_uidx
	on public.orders (lower(maropost_order_id))
	where maropost_order_id is not null and char_length(trim(maropost_order_id)) > 0;
