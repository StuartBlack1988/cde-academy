-- VLCD costs R2,300 (individual and per seat) with 1 month of access; the
-- Foundation diabetes course gives 3 months. Orders and seat pools copy
-- access_months when they are created, so existing purchases keep their terms.
update public.courses
set individual_price_cents = 230000,
    seat_price_cents = 230000,
    access_months = 1,
    updated_at = now()
where slug = 'vlcd-course';

update public.courses
set access_months = 3,
    updated_at = now()
where slug = 'foundation-course';
