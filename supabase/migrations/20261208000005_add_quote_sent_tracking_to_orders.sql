alter table public.orders
  add column if not exists quote_sent_at timestamptz,
  add column if not exists quote_sent_to text,
  add column if not exists quote_sent_by uuid references auth.users(id) on delete set null;

create index if not exists orders_quote_sent_by_idx
  on public.orders (quote_sent_by);
