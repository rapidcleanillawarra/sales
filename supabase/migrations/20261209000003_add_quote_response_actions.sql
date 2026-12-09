-- Track customer cancellation and adjustment responses alongside approvals on order_quote_approvals.
alter table public.order_quote_approvals
	add column if not exists response_action text,
	add column if not exists responded_at timestamptz,
	add column if not exists responded_by_name text,
	add column if not exists response_note text,
	add column if not exists responded_ip text,
	add column if not exists responded_user_agent text;

alter table public.order_quote_approvals
	drop constraint if exists order_quote_approvals_response_action_check;

alter table public.order_quote_approvals
	add constraint order_quote_approvals_response_action_check
	check (response_action is null or response_action in ('approve', 'adjust', 'cancel'));

update public.order_quote_approvals
set
	response_action = 'approve',
	responded_at = approved_at,
	responded_by_name = approved_by_name,
	response_note = approval_note,
	responded_ip = approved_ip,
	responded_user_agent = approved_user_agent
where approved_at is not null
	and response_action is null;

drop index if exists public.order_quote_approvals_open_order_idx;

create index if not exists order_quote_approvals_open_order_idx
	on public.order_quote_approvals (order_id)
	where approved_at is null and responded_at is null and revoked_at is null;
