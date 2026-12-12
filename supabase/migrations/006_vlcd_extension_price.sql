-- VLCD extensions cost the same as the Foundation course's for now: R1,500 per
-- month. Admins can change it per course under "Extension per month".
update public.courses
set extension_price_cents = 150000,
    updated_at = now()
where slug = 'vlcd-course';
