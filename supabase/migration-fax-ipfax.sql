-- Fax numbers that send through the phone system's IP fax (email-to-fax)
-- instead of the fax service's API.
--
-- An IP fax number sends by emailing the document to <number>@ipfax.net from
-- the fax account's email address (the phone system checks it against the
-- fax user's email). There is no API to read what it received or whether a
-- send went through: those arrive by email at that address. So the portal
-- lists only what was sent from the portal, from fax_sends.

alter table public.fax_numbers
  add column if not exists provider text not null default 'humblefax',
  add column if not exists sender_email text;

do $$ begin
  alter table public.fax_numbers add constraint fax_numbers_provider check (provider in ('humblefax', 'ipfax'));
exception when duplicate_object then null; end $$;

-- What a portal send carried, for the list of IP fax sends.
alter table public.fax_sends
  add column if not exists subject text not null default '',
  add column if not exists file_names text[] not null default '{}';

-- AT Demo (phone system domain 284184): 805-507-5998, fax user 290 "Demo Fax".
insert into public.fax_numbers (number, account_id, label, provider, sender_email)
values ('18055075998', '7e531b23-bb13-4315-b95b-4e978216e539', 'Demo fax', 'ipfax', 'yash.h@atlantisutility.com')
on conflict (number) do update set provider = excluded.provider, sender_email = excluded.sender_email, label = excluded.label;

notify pgrst, 'reload schema';
