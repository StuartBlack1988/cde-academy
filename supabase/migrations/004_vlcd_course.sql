-- Adds the Very Low Calorie Diet (VLCD) course, as listed on
-- academy.cdeonline.co.za/vlcd-course/. It starts unpublished: the old site
-- shows no price, access period or module list, so an admin sets prices, the
-- TalentLMS course id and modules in /admin before publishing it.
insert into public.courses (
  slug, title, summary, landing,
  individual_price_cents, seat_price_cents, extension_price_cents,
  access_months, refund_percent, cpd_points, published
) values (
  'vlcd-course',
  'CDE Academy Very Low Calorie Diet (VLCD) Course for Healthcare Professionals',
  'A self-paced online course for dietitians, doctors, nurses and other registered health professionals on using a medically supervised Very Low Calorie Diet as a short-term tool in managing obesity.',
  jsonb_build_object(
    'overview', 'A VLCD programme is one of the tools available for managing obesity: a short-term approach that can kick-start a client''s wellness journey. This course covers its benefits across a range of conditions, who should and should not use it, when to take extra care, how to take a client through each phase from the intensive phase to weight maintenance, and the role of physical activity alongside it. Each module has pre- and post-module questions (80% to progress) and case studies, and you finish with a summative assessment.',
    'accreditation', 'Accredited by the Association for Dietetics in South Africa (ADSA) for 23 clinical points. Reference DT/A01/2022/00148.'
  ),
  0,
  0,
  0,
  6,
  50,
  23,
  false
)
on conflict (slug) do nothing;
