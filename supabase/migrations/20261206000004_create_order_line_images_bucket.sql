insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
	'order-line-images',
	'order-line-images',
	true,
	5242880,
	array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set
	public = excluded.public,
	file_size_limit = excluded.file_size_limit,
	allowed_mime_types = excluded.allowed_mime_types;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'storage'
		  and tablename = 'objects'
		  and policyname = 'order_line_images_select_admin_or_sales'
	) then
		create policy order_line_images_select_admin_or_sales
			on storage.objects
			for select
			to authenticated
			using (
				bucket_id = 'order-line-images'
				and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
			);
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'storage'
		  and tablename = 'objects'
		  and policyname = 'order_line_images_insert_admin_or_sales'
	) then
		create policy order_line_images_insert_admin_or_sales
			on storage.objects
			for insert
			to authenticated
			with check (
				bucket_id = 'order-line-images'
				and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
			);
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'storage'
		  and tablename = 'objects'
		  and policyname = 'order_line_images_update_admin_or_sales'
	) then
		create policy order_line_images_update_admin_or_sales
			on storage.objects
			for update
			to authenticated
			using (
				bucket_id = 'order-line-images'
				and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
			)
			with check (
				bucket_id = 'order-line-images'
				and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
			);
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'storage'
		  and tablename = 'objects'
		  and policyname = 'order_line_images_delete_admin_or_sales'
	) then
		create policy order_line_images_delete_admin_or_sales
			on storage.objects
			for delete
			to authenticated
			using (
				bucket_id = 'order-line-images'
				and (select private.has_any_role(array['superadmin', 'sales']::public.app_role[]))
			);
	end if;
end
$$;
