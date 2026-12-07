-- WhatsApp, through Meta's WhatsApp Cloud API (lib/whatsapp.ts). The
-- connection itself (phone number id, access token, app secret) is a row in
-- `integrations` with provider 'whatsapp'; Meta posts incoming messages and
-- delivery updates to that row's private webhook URL. This keeps every
-- message, so Messages can show WhatsApp threads beside texts. Safe to re-run.
--
-- Server-only (no policies: nothing but the service role reads or writes it),
-- like call_tasks.

create table if not exists public.whatsapp_messages (
  id              bigserial primary key,
  account_id      uuid not null references public.accounts(id) on delete cascade,
  integration_id  uuid references public.integrations(id) on delete set null,
  -- Meta's message id (wamid…); unique, so a redelivered webhook is a no-op.
  wa_message_id   text unique,
  -- The customer's WhatsApp number, digits only with country code (wa_id).
  wa_id           text not null,
  contact_name    text not null default '',
  direction       text not null check (direction in ('in', 'out')),
  -- text, image, document, audio, video, sticker, location, template, …
  type            text not null default 'text',
  body            text not null default '',
  media_id        text,
  media_mime      text,
  media_name      text,
  -- Outgoing: accepted, sent, delivered, read, failed. Incoming: received, read.
  status          text not null default 'received',
  error           text,
  sent_by_email   text,
  sent_by_name    text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists whatsapp_messages_thread on public.whatsapp_messages (account_id, wa_id, created_at desc);
create index if not exists whatsapp_messages_recent on public.whatsapp_messages (account_id, created_at desc);
alter table public.whatsapp_messages enable row level security;
