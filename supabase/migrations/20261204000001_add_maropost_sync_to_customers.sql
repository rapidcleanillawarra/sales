alter table public.customers
	add column if not exists maropost_customer_id text,
	add column if not exists maropost_linked boolean not null default false,
	add column if not exists maropost_sync_status text not null default 'local_only',
	add column if not exists maropost_last_synced_at timestamptz,
	add column if not exists maropost_sync_error text;

do $$
begin
	if not exists (
		select 1
		from pg_constraint
		where conname = 'customers_maropost_sync_status_check'
		  and conrelid = 'public.customers'::regclass
	) then
		alter table public.customers
			add constraint customers_maropost_sync_status_check
			check (maropost_sync_status in ('local_only', 'pending', 'synced', 'failed'));
	end if;
end
$$;

create index if not exists customers_maropost_sync_status_idx
	on public.customers (maropost_sync_status)
	where maropost_sync_status <> 'local_only';

create unique index if not exists customers_maropost_customer_id_uidx
	on public.customers (maropost_customer_id)
	where maropost_customer_id is not null;
