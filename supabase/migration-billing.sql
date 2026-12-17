-- Billing through Stripe (lib/stripe.ts): each client account is a Stripe
-- customer, invoiced from the portal's Billing page and paying there.
-- Invoices themselves live in Stripe; the portal reads them from it. Safe
-- to re-run.

alter table public.accounts add column if not exists stripe_customer_id text;
alter table public.accounts add column if not exists billing_email text;
create unique index if not exists accounts_stripe_customer on public.accounts (stripe_customer_id) where stripe_customer_id is not null;
