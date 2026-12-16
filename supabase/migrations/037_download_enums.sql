-- Downloads (phase 2): a new order type and cart line type. On their own, because Postgres won't
-- let a new enum value be used in the transaction that adds it; 038 uses them.
alter type public.order_type add value if not exists 'download_purchase';
alter type public.cart_line_type add value if not exists 'download';
