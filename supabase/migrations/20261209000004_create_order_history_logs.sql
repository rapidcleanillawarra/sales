create table if not exists public.order_history_logs (
	id bigint generated always as identity primary key,
	order_id bigint not null references public.orders(id) on delete cascade,
	event_type text not null,
	category text not null,
	severity text not null default 'info',
	title text not null,
	description text,
	actor_type text not null default 'user',
	actor_user_id uuid references auth.users(id) on delete set null,
	actor_name text,
	actor_email text,
	actor_role text,
	metadata jsonb not null default '{}'::jsonb,
	occurred_at timestamptz not null default now(),
	created_at timestamptz not null default now(),
	constraint order_history_logs_event_type_check check (
		event_type in (
			'order_created',
			'backorder_created',
			'status_changed',
			'review_started',
			'review_approved',
			'review_cancelled',
			'order_updated',
			'review_draft_saved',
			'email_for_review_sent',
			'email_for_review_failed',
			'email_quote_ready_sent',
			'email_quote_ready_failed',
			'email_quote_response_sent',
			'email_quote_response_failed',
			'quote_sent',
			'quote_send_failed',
			'quote_approved',
			'quote_adjustment_requested',
			'quote_cancellation_requested',
			'maropost_order_created',
			'maropost_order_split',
			'maropost_held_backorder',
			'maropost_quote_updated',
			'maropost_quote_replaced',
			'maropost_cancelled_to_backorder',
			'maropost_sync_failed',
			'maropost_product_created',
			'note_added'
		)
	),
	constraint order_history_logs_category_check check (
		category in ('status', 'email', 'quote', 'maropost', 'edit', 'note')
	),
	constraint order_history_logs_severity_check check (
		severity in ('info', 'success', 'warning', 'error')
	),
	constraint order_history_logs_actor_type_check check (
		actor_type in ('user', 'customer', 'system')
	),
	constraint order_history_logs_title_check check (
		char_length(trim(title)) > 0 and char_length(title) <= 200
	),
	constraint order_history_logs_description_check check (
		description is null or char_length(description) <= 4000
	)
);

create index if not exists order_history_logs_order_occurred_idx
	on public.order_history_logs (order_id, occurred_at desc, id desc);

create index if not exists order_history_logs_order_category_idx
	on public.order_history_logs (order_id, category, occurred_at desc);

create index if not exists order_history_logs_actor_user_idx
	on public.order_history_logs (actor_user_id)
	where actor_user_id is not null;

revoke all on public.order_history_logs from public, anon;
grant select, insert on public.order_history_logs to authenticated;

alter table public.order_history_logs enable row level security;

do $$
begin
	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'order_history_logs'
		  and policyname = 'order_history_logs_select_admin_or_sales'
	) then
		create policy order_history_logs_select_admin_or_sales
			on public.order_history_logs
			for select
			to authenticated
			using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;

	if not exists (
		select 1 from pg_policies
		where schemaname = 'public'
		  and tablename = 'order_history_logs'
		  and policyname = 'order_history_logs_insert_admin_or_sales'
	) then
		create policy order_history_logs_insert_admin_or_sales
			on public.order_history_logs
			for insert
			to authenticated
			with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
	end if;
end
$$;

-- Backfill 1: Order creation and linked backorder creation
insert into public.order_history_logs (
	order_id,
	event_type,
	category,
	severity,
	title,
	description,
	actor_type,
	actor_user_id,
	actor_name,
	actor_email,
	actor_role,
	metadata,
	occurred_at,
	created_at
)
select
	o.id,
	case when o.parent_order_id is not null then 'backorder_created' else 'order_created' end,
	'status',
	'success',
	left(
		case
			when o.parent_order_id is not null then 'Backorder created'
			else o.order_type || ' created'
		end,
		200
	),
	left(
		case
			when o.parent_order_id is not null and parent_o.order_number is not null
				then 'Split from parent order ' || parent_o.order_number
			else 'Initial status: ' || o.status
		end,
		4000
	),
	case when o.created_by is not null then 'user' else 'system' end,
	o.created_by,
	nullif(trim(coalesce(p.full_name, '')), ''),
	nullif(trim(coalesce(p.email, '')), ''),
	ur.role::text,
	jsonb_strip_nulls(
		jsonb_build_object(
			'orderNumber', o.order_number,
			'orderType', o.order_type,
			'status', o.status,
			'grandTotal', o.grand_total,
			'parentOrderId', o.parent_order_id,
			'parentOrderNumber', parent_o.order_number,
			'backfilled', true
		)
	),
	o.created_at,
	o.created_at
from public.orders o
left join public.orders parent_o on parent_o.id = o.parent_order_id
left join public.profiles p on p.id = o.created_by
left join public.user_roles ur on ur.user_id = o.created_by
where not exists (
	select 1
	from public.order_history_logs h
	where h.order_id = o.id
	  and h.event_type in ('order_created', 'backorder_created')
);

-- Backfill 2: Sent customer quotes
insert into public.order_history_logs (
	order_id,
	event_type,
	category,
	severity,
	title,
	description,
	actor_type,
	actor_user_id,
	actor_name,
	actor_email,
	actor_role,
	metadata,
	occurred_at,
	created_at
)
select
	q.order_id,
	'quote_sent',
	'quote',
	'success',
	'Quote sent to customer',
	left(
		case
			when coalesce(array_length(q.to_recipients, 1), 0) > 0
				then 'Sent to ' || array_to_string(q.to_recipients, ', ')
			else 'Quote email sent'
		end,
		4000
	),
	case when q.sent_by is not null then 'user' else 'system' end,
	q.sent_by,
	nullif(trim(coalesce(q.sent_by_name, '')), ''),
	nullif(trim(coalesce(q.sent_by_email, q.from_email, '')), ''),
	ur.role::text,
	jsonb_build_object(
		'quoteLogId', q.id,
		'fromEmail', q.from_email,
		'toRecipients', to_jsonb(q.to_recipients),
		'ccRecipients', to_jsonb(q.cc_recipients),
		'subject', q.subject,
		'includedBackorders', q.included_backorders,
		'backfilled', true
	),
	q.sent_at,
	q.created_at
from public.order_quote_logs q
left join public.user_roles ur on ur.user_id = q.sent_by
where not exists (
	select 1
	from public.order_history_logs h
	where h.order_id = q.order_id
	  and h.event_type = 'quote_sent'
	  and h.metadata ->> 'quoteLogId' = q.id::text
);

-- Backfill 3: Customer quote responses (approved, adjustment requested, cancellation requested)
insert into public.order_history_logs (
	order_id,
	event_type,
	category,
	severity,
	title,
	description,
	actor_type,
	actor_user_id,
	actor_name,
	actor_email,
	actor_role,
	metadata,
	occurred_at,
	created_at
)
select
	a.order_id,
	case
		when coalesce(a.response_action, case when a.approved_at is not null then 'approve' else null end) = 'approve'
			then 'quote_approved'
		when coalesce(a.response_action, case when a.approved_at is not null then 'approve' else null end) = 'adjust'
			then 'quote_adjustment_requested'
		else 'quote_cancellation_requested'
	end,
	'quote',
	case
		when coalesce(a.response_action, case when a.approved_at is not null then 'approve' else null end) = 'approve'
			then 'success'
		else 'warning'
	end,
	case
		when coalesce(a.response_action, case when a.approved_at is not null then 'approve' else null end) = 'approve'
			then 'Customer approved quote'
		when coalesce(a.response_action, case when a.approved_at is not null then 'approve' else null end) = 'adjust'
			then 'Customer requested quote adjustment'
		else 'Customer requested quote cancellation'
	end,
	left(nullif(trim(coalesce(a.response_note, a.approval_note, '')), ''), 4000),
	'customer',
	null,
	coalesce(
		nullif(trim(coalesce(a.responded_by_name, '')), ''),
		nullif(trim(coalesce(a.approved_by_name, '')), ''),
		'Customer'
	),
	null,
	'customer',
	jsonb_strip_nulls(
		jsonb_build_object(
			'approvalId', a.id,
			'quoteLogId', a.quote_log_id,
			'responseAction', coalesce(a.response_action, case when a.approved_at is not null then 'approve' else null end),
			'purchaseOrderNumber', nullif(trim(coalesce(a.approved_po_number, '')), ''),
			'note', nullif(trim(coalesce(a.response_note, a.approval_note, '')), ''),
			'backfilled', true
		)
	),
	coalesce(a.responded_at, a.approved_at, a.created_at),
	coalesce(a.responded_at, a.approved_at, a.created_at)
from public.order_quote_approvals a
where (a.approved_at is not null or a.responded_at is not null)
  and coalesce(a.response_action, case when a.approved_at is not null then 'approve' else null end) in ('approve', 'adjust', 'cancel')
  and not exists (
	select 1
	from public.order_history_logs h
	where h.order_id = a.order_id
	  and h.metadata ->> 'approvalId' = a.id::text
);

-- Backfill 4: Maropost synced orders
insert into public.order_history_logs (
	order_id,
	event_type,
	category,
	severity,
	title,
	description,
	actor_type,
	actor_user_id,
	actor_name,
	actor_email,
	actor_role,
	metadata,
	occurred_at,
	created_at
)
select
	o.id,
	'maropost_order_created',
	'maropost',
	'success',
	'Created Quote in Maropost',
	left('Maropost Order ID: ' || trim(o.maropost_order_id), 4000),
	'system',
	null,
	'Maropost Sync',
	null,
	'system',
	jsonb_build_object(
		'maropostOrderId', trim(o.maropost_order_id),
		'backfilled', true
	),
	o.maropost_synced_at,
	o.maropost_synced_at
from public.orders o
where o.maropost_order_id is not null
  and char_length(trim(o.maropost_order_id)) > 0
  and o.maropost_synced_at is not null
  and not exists (
	select 1
	from public.order_history_logs h
	where h.order_id = o.id
	  and h.event_type = 'maropost_order_created'
);

-- Backfill 5: Maropost created products linked to orders
insert into public.order_history_logs (
	order_id,
	event_type,
	category,
	severity,
	title,
	description,
	actor_type,
	actor_user_id,
	actor_name,
	actor_email,
	actor_role,
	metadata,
	occurred_at,
	created_at
)
select
	m.order_id,
	'maropost_product_created',
	'maropost',
	'info',
	'Created product in Maropost',
	left(m.sku || ' — ' || m.model, 4000),
	case when m.created_by is not null then 'user' else 'system' end,
	m.created_by,
	nullif(trim(coalesce(p.full_name, '')), ''),
	nullif(trim(coalesce(p.email, '')), ''),
	ur.role::text,
	jsonb_strip_nulls(
		jsonb_build_object(
			'maropostCreatedProductId', m.id,
			'sku', m.sku,
			'model', m.model,
			'brand', m.brand,
			'supplierName', nullif(trim(coalesce(m.supplier_name, '')), ''),
			'maropostInventoryId', nullif(trim(coalesce(m.maropost_inventory_id, '')), ''),
			'backfilled', true
		)
	),
	m.created_at,
	m.created_at
from public.maropost_created_products m
left join public.profiles p on p.id = m.created_by
left join public.user_roles ur on ur.user_id = m.created_by
where m.order_id is not null
  and not exists (
	select 1
	from public.order_history_logs h
	where h.order_id = m.order_id
	  and h.event_type = 'maropost_product_created'
	  and h.metadata ->> 'maropostCreatedProductId' = m.id::text
);
