alter table public.order_emails
	add column if not exists web_link text,
	add column if not exists mailbox_web_links jsonb not null default '{}'::jsonb,
	add column if not exists conversation_root_id text not null default '';
