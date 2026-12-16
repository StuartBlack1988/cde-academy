-- One receipt per checkout, emailed to the payer once every invoice in it is done (or has stopped
-- retrying). receipt_sent_at claims it, so two worker runs never send it twice.
alter table public.checkouts add column receipt_sent_at timestamptz;

-- Checkouts paid before this had their receipts sent per invoice already.
update public.checkouts set receipt_sent_at = created_at where status = 'paid';

create index checkouts_receipt_due_idx on public.checkouts (created_at) where status = 'paid' and receipt_sent_at is null;
