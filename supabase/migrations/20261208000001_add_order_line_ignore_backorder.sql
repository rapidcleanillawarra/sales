alter table public.order_lines
	add column if not exists ignore_backorder boolean not null default false;
