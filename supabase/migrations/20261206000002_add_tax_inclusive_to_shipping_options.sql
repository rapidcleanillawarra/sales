alter table public.shipping_options
	add column if not exists tax_inclusive boolean not null default false;

do $$
begin
	if not exists (
		select 1 from pg_constraint
		where conname = 'shipping_options_tax_flags_exclusive'
		  and conrelid = 'public.shipping_options'::regclass
	) then
		alter table public.shipping_options
			add constraint shipping_options_tax_flags_exclusive
			check (not (tax_free and tax_inclusive));
	end if;
end
$$;
