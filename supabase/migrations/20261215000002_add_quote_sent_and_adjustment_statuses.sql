alter table public.orders
	drop constraint if exists orders_status_check;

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
			'Backorder',
			'New',
			'Pending',
			'Approved',
			'Pick',
			'Pack',
			'Dispatched',
			'Completed',
			'Cancelled'
		)
	);

-- Backfill orders in Quote Ready / Quote whose latest quote approval requested adjustment
update public.orders o
set status = 'Quote Adjustment'
where o.status in ('Quote Ready', 'Quote')
	and exists (
		select 1
		from (
			select a.response_action
			from public.order_quote_approvals a
			where a.order_id = o.id
			order by a.created_at desc, a.id desc
			limit 1
		) latest
		where latest.response_action = 'adjust'
	);

-- Backfill remaining orders in Quote Ready / Quote that have already been emailed to customers
update public.orders o
set status = 'Quote Sent'
where o.status in ('Quote Ready', 'Quote')
	and o.quote_sent_at is not null;
