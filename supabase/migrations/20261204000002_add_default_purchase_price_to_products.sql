alter table public.products
	add column if not exists default_purchase_price numeric(12,4) not null default 0.0000;

do $$
begin
	if not exists (
		select 1
		from pg_constraint
		where conname = 'products_default_purchase_price_non_negative'
		  and conrelid = 'public.products'::regclass
	) then
		alter table public.products
			add constraint products_default_purchase_price_non_negative
			check (default_purchase_price >= 0);
	end if;
end
$$;
