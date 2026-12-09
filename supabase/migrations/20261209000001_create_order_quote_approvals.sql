create table if not exists public.order_quote_approvals (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders(id) on delete cascade,
  quote_log_id bigint references public.order_quote_logs(id) on delete set null,
  token_hash text not null unique,
  quote_snapshot_hash text not null,
  included_backorders boolean not null default false,
  sent_to_emails text[] not null default '{}'::text[],
  sent_from_email text not null,
  sent_by uuid references auth.users(id) on delete set null,
  sent_by_name text,
  sent_by_email text not null default '',
  expires_at timestamptz not null,
  revoked_at timestamptz,
  approved_at timestamptz,
  approved_by_name text,
  approved_po_number text,
  approval_note text,
  approved_ip text,
  approved_user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists order_quote_approvals_order_created_idx
  on public.order_quote_approvals (order_id, created_at desc, id desc);

create index if not exists order_quote_approvals_sent_by_idx
  on public.order_quote_approvals (sent_by);

create index if not exists order_quote_approvals_open_order_idx
  on public.order_quote_approvals (order_id)
  where approved_at is null and revoked_at is null;

revoke all on public.order_quote_approvals from public, anon;
grant select, insert, update on public.order_quote_approvals to authenticated;

alter table public.order_quote_approvals enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'order_quote_approvals' and policyname = 'order_quote_approvals_select_admin_or_sales'
  ) then
    create policy order_quote_approvals_select_admin_or_sales
      on public.order_quote_approvals
      for select
      to authenticated
      using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'order_quote_approvals' and policyname = 'order_quote_approvals_insert_admin_or_sales'
  ) then
    create policy order_quote_approvals_insert_admin_or_sales
      on public.order_quote_approvals
      for insert
      to authenticated
      with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'order_quote_approvals' and policyname = 'order_quote_approvals_update_admin_or_sales'
  ) then
    create policy order_quote_approvals_update_admin_or_sales
      on public.order_quote_approvals
      for update
      to authenticated
      using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])))
      with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
  end if;
end $$;
