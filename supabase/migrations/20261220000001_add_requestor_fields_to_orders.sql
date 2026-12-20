alter table public.orders
  add column if not exists requestor_email text,
  add column if not exists requestor_name text;

create index if not exists orders_requestor_email_idx
  on public.orders (lower(requestor_email))
  where requestor_email is not null;
