alter table public.orders
	drop constraint if exists orders_status_check;

update public.orders
set status = 'Quote Approved'
where status = 'Approved';

alter table public.orders
	add constraint orders_status_check
	check (
		status in (
			'For Review',
			'Under Review',
			'Quote Ready',
			'Quote',
			'Quote Sent',
			'Quote Adjustment',
			'Quote Approved',
			'Backorder',
			'New',
			'Pending',
			'Pick',
			'Pack',
			'Dispatched',
			'Completed',
			'Cancelled'
		)
	);
