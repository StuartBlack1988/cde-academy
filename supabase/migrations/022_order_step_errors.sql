-- The worker's provisioning and invoicing errors get columns of their own instead of keys in
-- orders.metadata. Writing them no longer copies the whole metadata blob read at the start of
-- a pass (which could undo another write), and a later success clears them.

alter table public.orders
  add column provision_error text,
  add column invoice_error text,
  -- A paid individual enrolment for someone already enrolled: nothing is provisioned until an admin acts.
  add column duplicate_of_enrolment uuid references public.enrolments (id);

update public.orders
set provision_error = metadata ->> 'provisionError',
    invoice_error = metadata ->> 'invoiceError',
    duplicate_of_enrolment = (metadata ->> 'duplicateOfEnrolmentId')::uuid,
    metadata = metadata - 'provisionError' - 'invoiceError' - 'duplicateOfEnrolmentId'
where metadata ?| array['provisionError', 'invoiceError', 'duplicateOfEnrolmentId'];

comment on column public.orders.provision_error is 'Why provisioning last failed; cleared when it succeeds.';
comment on column public.orders.invoice_error is 'Why invoicing last failed; cleared when it succeeds.';
comment on column public.orders.duplicate_of_enrolment is 'Set when the payer was already enrolled on the course: the order is held for an admin.';
