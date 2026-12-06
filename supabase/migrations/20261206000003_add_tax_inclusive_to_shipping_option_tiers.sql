alter table public.shipping_option_tiers
	add column if not exists tax_inclusive boolean not null default false;
