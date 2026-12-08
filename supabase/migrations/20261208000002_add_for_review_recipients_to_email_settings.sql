alter table public.email_settings
	add column if not exists for_review_recipients text[]
		not null
		default array[
			'marketing@rapidcleanillawarra.com.au',
			'orders@rapidcleanillawarra.com.au'
		]::text[];

do $$
begin
	if not exists (
		select 1
		from pg_constraint
		where conname = 'email_settings_for_review_recipients_limit'
		  and conrelid = 'public.email_settings'::regclass
	) then
		alter table public.email_settings
			add constraint email_settings_for_review_recipients_limit
			check (cardinality(for_review_recipients) <= 20);
	end if;
end
$$;
