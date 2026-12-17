-- Contact avatars and where each contact came from.
--
-- Kept on contact_notes (one row per contact, keyed by account and
-- "<book>:<contact id>"), because the phone system's contacts have no field
-- for either. `source` is set when the portal adds a contact ("portal");
-- Google-synced contacts are recognised from google_contacts instead, and a
-- contact with neither was added on a phone, the mobile app or before the
-- portal kept track.
--
-- Run once in the Supabase SQL editor, after migration-contact-notes.sql.
-- Safe to re-run.

alter table public.contact_notes add column if not exists avatar     text not null default '';
alter table public.contact_notes add column if not exists source     text not null default '';
alter table public.contact_notes add column if not exists source_by  text not null default '';
alter table public.contact_notes add column if not exists source_at  timestamptz;
