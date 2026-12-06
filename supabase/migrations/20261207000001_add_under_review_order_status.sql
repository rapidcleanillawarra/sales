alter table public.orders
	drop constraint if exists orders_status_check;

alter table public.orders
	add constraint orders_status_check
	check (status in ('For Review', 'Under Review', 'New', 'Pending', 'Approved', 'Pick', 'Pack', 'Dispatched', 'Completed', 'Cancelled'));

drop policy if exists orders_update_admin_or_sales on public.orders;
create policy orders_update_admin_or_sales
	on public.orders
	for update
	to authenticated
	using (
		(select private.is_superadmin())
		or (
			(select private.has_any_role(array['sales']::public.app_role[]))
			and status <> 'Under Review'
		)
	)
	with check (
		(select private.is_superadmin())
		or (
			(select private.has_any_role(array['sales']::public.app_role[]))
			and status <> 'Under Review'
		)
	);

drop policy if exists orders_delete_admin_or_sales on public.orders;
create policy orders_delete_admin_or_sales
	on public.orders
	for delete
	to authenticated
	using (
		(select private.is_superadmin())
		or (
			(select private.has_any_role(array['sales']::public.app_role[]))
			and status <> 'Under Review'
		)
	);

drop policy if exists order_lines_insert_admin_or_sales on public.order_lines;
create policy order_lines_insert_admin_or_sales
	on public.order_lines
	for insert
	to authenticated
	with check (
		(select private.is_superadmin())
		or (
			(select private.has_any_role(array['sales']::public.app_role[]))
			and exists (
				select 1
				from public.orders o
				where o.id = order_id
				  and o.status <> 'Under Review'
			)
		)
	);

drop policy if exists order_lines_update_admin_or_sales on public.order_lines;
create policy order_lines_update_admin_or_sales
	on public.order_lines
	for update
	to authenticated
	using (
		(select private.is_superadmin())
		or (
			(select private.has_any_role(array['sales']::public.app_role[]))
			and exists (
				select 1
				from public.orders o
				where o.id = order_id
				  and o.status <> 'Under Review'
			)
		)
	)
	with check (
		(select private.is_superadmin())
		or (
			(select private.has_any_role(array['sales']::public.app_role[]))
			and exists (
				select 1
				from public.orders o
				where o.id = order_id
				  and o.status <> 'Under Review'
			)
		)
	);

drop policy if exists order_lines_delete_admin_or_sales on public.order_lines;
create policy order_lines_delete_admin_or_sales
	on public.order_lines
	for delete
	to authenticated
	using (
		(select private.is_superadmin())
		or (
			(select private.has_any_role(array['sales']::public.app_role[]))
			and exists (
				select 1
				from public.orders o
				where o.id = order_id
				  and o.status <> 'Under Review'
			)
		)
	);
