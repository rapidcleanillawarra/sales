alter table public.orders
	drop constraint if exists orders_status_check;

alter table public.orders
	add constraint orders_status_check
	check (status in ('For Review', 'New', 'Pending', 'Approved', 'Pick', 'Pack', 'Dispatched', 'Completed', 'Cancelled'));

alter table public.orders
	alter column status set default 'For Review';
