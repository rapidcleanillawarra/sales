alter type public.app_role add value if not exists 'customer';

create or replace function private.is_staff_profile(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
	select exists (
		select 1
		from public.user_roles
		where user_id = target_user_id
		  and role = any(array['superadmin', 'sales']::public.app_role[])
	);
$$;

create or replace function public.list_account_managers()
returns table (
	id uuid,
	email text,
	full_name text,
	role public.app_role
)
language sql
stable
security definer
set search_path = ''
as $$
	select p.id, p.email, p.full_name, r.role
	from public.profiles p
	join public.user_roles r on r.user_id = p.id
	where private.has_any_role(array['superadmin', 'sales']::public.app_role[])
	  and r.role = any(array['superadmin', 'sales']::public.app_role[])
	order by coalesce(nullif(trim(p.full_name), ''), p.email) asc;
$$;
