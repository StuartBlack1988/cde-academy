-- Admins can switch refund requests off (profile → Admin → Refunds). Off, students aren't offered
-- a refund and new requests are refused; requests already made can still be processed.
alter table public.platform_settings add column refunds_enabled boolean not null default true;
