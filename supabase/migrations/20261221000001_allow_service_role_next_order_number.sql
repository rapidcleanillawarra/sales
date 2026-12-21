create or replace function public.next_order_number(p_order_type text default 'Sales Order')
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
	seq_val bigint;
	seq_text text;
	is_service_role boolean;
begin
	is_service_role :=
		coalesce(current_setting('role', true), '') = 'service_role'
		or coalesce(auth.jwt() ->> 'role', '') = 'service_role';

	if not is_service_role
		and not private.has_any_role(array['superadmin', 'sales']::public.app_role[])
	then
		raise exception 'Forbidden' using errcode = '42501';
	end if;

	seq_val := nextval('public.orders_number_seq');
	seq_text := seq_val::text;
	return 'QO-' || lpad(seq_text, greatest(6, char_length(seq_text)), '0');
end;
$$;

revoke all on function public.next_order_number(text) from public, anon;
grant execute on function public.next_order_number(text) to authenticated, service_role;
