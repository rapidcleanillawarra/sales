create table if not exists public.order_quote_logs (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders(id) on delete cascade,
  sent_by uuid references auth.users(id) on delete set null,
  sent_by_name text,
  sent_by_email text not null default '',
  from_email text not null,
  to_recipients text[] not null default '{}'::text[],
  cc_recipients text[] not null default '{}'::text[],
  subject text not null default '',
  included_backorders boolean not null default false,
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists order_quote_logs_order_sent_idx
  on public.order_quote_logs (order_id, sent_at desc, id desc);

create index if not exists order_quote_logs_sent_by_idx
  on public.order_quote_logs (sent_by);

revoke all on public.order_quote_logs from public, anon;
grant select, insert on public.order_quote_logs to authenticated;

alter table public.order_quote_logs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'order_quote_logs' and policyname = 'order_quote_logs_select_admin_or_sales'
  ) then
    create policy order_quote_logs_select_admin_or_sales
      on public.order_quote_logs
      for select
      to authenticated
      using ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'order_quote_logs' and policyname = 'order_quote_logs_insert_admin_or_sales'
  ) then
    create policy order_quote_logs_insert_admin_or_sales
      on public.order_quote_logs
      for insert
      to authenticated
      with check ((select private.has_any_role(array['superadmin', 'sales']::public.app_role[])));
  end if;
end $$;
