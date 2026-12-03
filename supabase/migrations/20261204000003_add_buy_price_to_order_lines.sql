alter table public.order_lines
	add column if not exists buy_price numeric(12,4) not null default 0.0000;

do $$
begin
	if not exists (
		select 1
		from pg_constraint
		where conname = 'order_lines_buy_price_non_negative'
		  and conrelid = 'public.order_lines'::regclass
	) then
		alter table public.order_lines
			add constraint order_lines_buy_price_non_negative
			check (buy_price >= 0);
	end if;
end
$$;
