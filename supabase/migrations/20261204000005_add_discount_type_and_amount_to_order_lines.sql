alter table public.order_lines
	add column if not exists discount_type text not null default 'percent',
	add column if not exists discount_amount numeric(12,2) not null default 0.00;

do $$
begin
	if not exists (
		select 1
		from pg_constraint
		where conname = 'order_lines_discount_type_check'
		  and conrelid = 'public.order_lines'::regclass
	) then
		alter table public.order_lines
			add constraint order_lines_discount_type_check
			check (discount_type in ('percent', 'amount'));
	end if;

	if not exists (
		select 1
		from pg_constraint
		where conname = 'order_lines_discount_amount_non_negative'
		  and conrelid = 'public.order_lines'::regclass
	) then
		alter table public.order_lines
			add constraint order_lines_discount_amount_non_negative
			check (discount_amount >= 0);
	end if;
end
$$;
