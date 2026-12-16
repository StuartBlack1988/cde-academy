# Phase 1 implementation plan: products, cart and checkout

Status: proposal, December 2026. Parent plan: [shop-downloads-videos.md](shop-downloads-videos.md) §3, §4, §8, §12.

## Goal

Every paid purchase on the site goes through **one cart**: individual course enrolments, an organisation's seats, course access extensions (individual and organisation) and seat hold extensions/reinstatements. Organisation purchases (seats, learner extensions, seat hold extensions) are always invoiced to the organisation; an organisation admin's other items can be invoiced to the organisation or to themselves. An organisation admin can pay for each of those separately (the default) or all together. Each line is set up on its own, so one failing integration never holds back the rest. The catalogue gets a `products` table that downloads (phase 2) and webinars (phase 3) slot into without another payment change. The admin Courses tab becomes **Products**.

Out of scope: downloads, webinars, the digital content licence, the new landing page. Not through the cart (they involve no payment by the buyer): admin free months and free hold extensions, hold extensions when the fee is R0, and admin-recorded manual payments.

## Decisions settled (December 2026)

1. **One invoice per party per payment**, with a line per item.
2. **Signed-out visitors can fill a cart.** It merges into their account when they sign in or register.
3. **Seats and extensions go through the cart too:** seat purchases, individual and organisation course extensions, and seat hold extensions/reinstatements are cart lines.
4. **Who a line is invoiced to.** Organisation-flow lines (seats, organisation learner extensions, seat hold extensions/reinstatements) are always invoiced to the organisation and can't be changed. Other lines (an admin's own course, their own extension; later downloads and webinars) can be set to the organisation or to the person; for an organisation admin they default to the organisation.
5. **"Separate payments" toggle, on by default.** On: the admin chooses which capacity to check out for (organisation or personal), and only those lines are paid; the rest stay in the cart. Off: one payment covers every line, with one invoice per party.
6. **Cart items untouched for 90 days are removed.**

## Design: a checkout groups orders

The parent plan sketched `orders` + `order_items`. In the code, every module points at an order (`enrolments.order_id`, `enrolment_extensions.order_id`, `seat_pools.order_id`, refunds, reconciliation, holds, admin read models), so that would be a rewrite. Instead:

| | `checkouts` (new) | `checkout_invoices` (new) | `orders` (existing, one per cart line) |
|---|---|---|---|
| Is | One Payfast payment, one receipt | One Xero invoice per party in the checkout (one with separate payments; up to two without) | One thing bought: an enrolment, seats, an extension, a hold extension; later a download or webinar |
| Who | `payer_user_id` | `bill_to_organisation_id` (null = the person) | `organisation_id`: whose seats/learners/hold it is (unchanged meaning); `bill_to_organisation_id`: who it's invoiced to |
| Payfast | `m_payment_id` = checkout id; `pf_payment_id` unique here | — | `pf_payment_id` copied onto each order (no longer unique) so refund code keeps working |
| Status | `pending` → `paid` | Created with the checkout | Marked `paid` with its checkout, in one transaction |
| Provisioning | — | — | Unchanged: `provision_status`, retries, admin Retry, per order |
| Invoicing | — | Moves here: `invoice_status`, `xero_invoice_id`, failures, retry | Invoice columns dropped |

- **Per-item provisioning comes free:** the worker already provisions each paid order on its own, with its own retries.
- **Refunds keep working:** `refundPartsFor` builds parts from `order.pf_payment_id` + the order's amount; several orders sharing one payment just means partial refunds of that payment, which `allocateRefund` handles. The credit note goes against the invoice the line was on.
- **Xero matches the payment:** with separate payments, one invoice equals one Payfast settlement. Paid together, the two invoices add up to it, and Xero matches one bank line to several invoices.
- **Who is invoiced is separate from what was bought** only for personal-flow lines: an admin's own course can be invoiced to the organisation. Organisation-flow lines are always invoiced to the organisation that owns them.

## Cart lines

A cart line stores **what the person asked for** and **who it's invoiced to**, not a price; it's priced and checked again when the cart is shown and at checkout, with the same rules `createCheckout` uses today (dates, lapsed fees and hold stages can change while it sits in the cart).

| Line type | Stored | Who can add it | Becomes order type |
|---|---|---|---|
| `enrolment` | product (course) | anyone, also signed out | `individual_enrolment` |
| `seats` | product (course), quantity | org admin with `buy_seats` | `seat_purchase` |
| `individual_extension` | enrolment id, months | the learner | `individual_extension` (+ lapsed fee) |
| `org_extension` | course, enrolment ids, months | org admin with `buy_seats` | `org_extension` (+ lapsed fee per lapsed learner) |
| `hold_extension` | course, action `extend`/`reinstate` | org admin with `buy_seats` | `hold_extension` (pools chosen at checkout by `extendablePools`) |

Rules (in `lib/cart-rules.ts`):
- **Combining:** adding seats for a course that's already in the cart adds to its quantity, up to `MAX_SEATS_PER_ORDER`. A second extension of the same enrolment replaces the first. Hold extend/reinstate: one line per course.
- **Conflicts:** an `enrolment` line for a course the person is already on, or has an invite for, shows the existing blocked message. An extension line whose enrolment was refunded or can no longer be extended, or a hold line outside its window, shows why, and paying for it is blocked until it's removed.
- **Signed out:** only `enrolment` lines (seats and extensions are started from the portals, which need sign-in).
- **Limit:** `MAX_CART_LINES` (e.g. 20).

### Invoiced to: organisation or personal, per line

- **Organisation-flow lines are fixed:** `seats`, `org_extension` and `hold_extension` are always invoiced to their organisation. They show "Invoiced to Acme Clinic" with no control, and the server refuses any other value.
- **Personal-flow lines can be switched:** `enrolment` and `individual_extension` (and, in later phases, downloads and webinars). For an organisation admin with the `buy_seats` permission, each such line has a small `Segmented` control: **Acme Clinic** / **<their name>**, defaulting to the organisation. Everyone else's personal-flow lines are always personal and show no control.
- **Stored:** `cart_items.bill_to_organisation_id`, checked on the server whenever it's set and again at checkout. For organisation-flow lines it must equal the line's `organisation_id`. For personal-flow lines it's null (personal) or the user's own organisation while they hold `buy_seats`. If they lose the permission or leave the organisation, those lines show an issue and must be switched to personal or removed.
- **Organisation:** invoiced to the organisation's billing contact with its VAT number (as today for organisation orders), and its billing email gets the invoice.
- **Personal:** invoiced to the person, with no VAT number.

### Paying: separate payments toggle and capacity

Below the lines, when the cart holds lines for both parties:

1. **Separate payments** switch (`role="switch"`, on by default).
2. **On:** a `Segmented` choice **Check out as: Acme Clinic (organisation) / <name> (personal)**, defaulting to the organisation. The total and the list highlight the lines for that capacity. **Pay** takes only those lines: one payment, one invoice. The other lines stay in the cart for a second checkout.
3. **Off:** **Pay** takes every line in one payment; the checkout makes one invoice to the organisation for its lines and one to the person for theirs. The receipt lists every line and attaches both invoices.

When every line is for one party (the usual case), neither the switch nor the capacity choice is shown: **Pay** pays them all, with one invoice.

The toggle and capacity choice are part of the checkout request (`separate: boolean`, `capacity: "organisation" | "personal"`), not stored. After paying, Payfast returns to `/cart?paid=1`, which confirms what was bought, links to the student and/or client portal, and shows what's still in the cart.

## Database (two migrations, then regenerate types)

Production data is test data, so the migrations backfill simply and drop old columns straight away. Dropping the invoice columns on `orders` in the same migration is deliberate: the regenerated types make `tsc` list every place that uses them.

### `032_checkouts.sql`

```sql
create table public.checkouts (
  id uuid primary key default gen_random_uuid(),
  payer_user_id uuid not null references public.profiles (id),
  status public.order_status not null default 'pending',
  amount_cents integer not null check (amount_cents >= 0),
  pf_payment_id text unique,
  payment_method text not null default 'payfast',  -- match orders' existing type
  payment_reference text,
  paid_at timestamptz,
  cart_item_ids uuid[] not null default '{}',      -- removed from the cart when paid
  created_at timestamptz not null default now()
);
create index checkouts_payer_idx on public.checkouts (payer_user_id);

-- One Xero invoice per party in a checkout: bill_to_organisation_id null = the person.
create table public.checkout_invoices (
  id uuid primary key default gen_random_uuid(),
  checkout_id uuid not null references public.checkouts (id) on delete cascade,
  bill_to_organisation_id uuid references public.organisations (id),
  amount_cents integer not null check (amount_cents >= 0),
  xero_invoice_id text,
  invoice_status public.job_status not null default 'pending',
  invoice_error text,
  invoice_failures integer not null default 0,
  invoice_retry_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index checkout_invoices_party
  on public.checkout_invoices (checkout_id, coalesce(bill_to_organisation_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index checkout_invoices_bill_to_idx on public.checkout_invoices (bill_to_organisation_id);
create index checkout_invoices_due_idx on public.checkout_invoices (invoice_status);

alter table public.orders
  add column checkout_id uuid references public.checkouts (id),
  add column bill_to_organisation_id uuid references public.organisations (id);
-- backfill: one checkout and one checkout_invoice per existing order, copying status,
-- payment and invoice fields; bill_to = the order's organisation
alter table public.orders alter column checkout_id set not null;
create index orders_checkout_idx on public.orders (checkout_id);
alter table public.orders drop constraint orders_pf_payment_id_key;
alter table public.orders
  drop column xero_invoice_id, drop column invoice_status, drop column invoice_error,
  drop column invoice_failures, drop column invoice_retry_at;
```

Functions, so a checkout is never half-written or half-paid:
- `create_checkout(p_payer uuid, p_lines jsonb, p_cart_items uuid[]) returns uuid`: inserts the checkout, its orders (each with its `organisation_id` and `bill_to_organisation_id`) and one `checkout_invoices` row per distinct `bill_to_organisation_id`, in one transaction; amounts are the sums of the lines; free when every line is R0 (paid and invoiced at once, as free orders are today).
- `mark_checkout_paid(p_checkout uuid, p_pf_payment_id text) returns boolean`: `pending` → `paid` on the checkout and all its orders, copies `pf_payment_id`, deletes the checkout's `cart_item_ids`; false if already paid.

RLS: `enable row level security` on both; select policies for the payer's own rows, the organisation's invoices (`bill_to_organisation_id = my_org()`) and admins, in the `001_init.sql` style.

### `033_products_cart.sql`

```sql
create type public.product_kind as enum ('course', 'download', 'video');
create type public.cart_line_type as enum ('enrolment', 'seats', 'individual_extension', 'org_extension', 'hold_extension');

create table public.product_categories (
  id uuid primary key default gen_random_uuid(),
  kind public.product_kind not null,
  name text not null,
  slug text not null unique,
  sort integer not null default 0
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  kind public.product_kind not null,
  category_id uuid references public.product_categories (id),
  course_id uuid unique references public.courses (id),
  price_cents integer check (price_cents >= 0),   -- null for courses: their prices stay on courses
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  check ((kind = 'course') = (course_id is not null))
);
-- backfill one product per course

create table public.cart_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  organisation_id uuid references public.organisations (id) on delete cascade,          -- whose seats/learners/hold
  bill_to_organisation_id uuid references public.organisations (id) on delete set null, -- who it's invoiced to; null = personal
  line_type public.cart_line_type not null,
  product_id uuid not null references public.products (id) on delete cascade,
  quantity integer not null default 1 check (quantity between 1 and 1000),
  months integer check (months between 1 and 24),
  enrolment_ids uuid[] not null default '{}',
  hold_action text check (hold_action in ('extend', 'reinstate')),
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),  -- the 90-day expiry counts from here
  -- organisation-flow lines are always invoiced to their organisation
  check (line_type not in ('seats', 'org_extension', 'hold_extension')
         or (organisation_id is not null and bill_to_organisation_id = organisation_id))
);
create unique index cart_enrolment_once on public.cart_items (user_id, product_id) where line_type = 'enrolment';
create unique index cart_seats_once on public.cart_items (user_id, organisation_id, product_id) where line_type = 'seats';
create unique index cart_hold_once on public.cart_items (user_id, organisation_id, product_id) where line_type = 'hold_extension';

alter table public.orders add column product_id uuid references public.products (id);
alter table public.orders alter column course_id drop not null;  -- downloads/webinars have no course
```

- **As built:** a trigger on `courses` makes each course's product (so courses made by scripts and tests get one too), not `createCourse`; `orders.course_id` stays not null until phase 2; `cart_items.bill_to_organisation_id` cascades on delete instead of nulling; the organisation-line check uses `is not distinct from`, because `bill_to = organisation_id` with a null bill-to passes a check; `create_checkout` fills each order's `product_id` from its course when the line doesn't give one.
- A course's prices (individual, seat, extension) and fees stay where they are; its product row is how it appears in the catalogue and the cart. Every course has its product row; `published` on the course still decides whether new enrolments and seats can be bought (extensions still work on an unpublished course, as today).
- RLS: products readable when `active`; cart items select own rows.

Then: `npx supabase migration up` and `npx supabase gen types typescript --local --schema public > lib/database.types.ts`.

## Code changes

### Pricing: split `createCheckout` into "price a line" and "start a payment"

The rules in today's `createCheckout` and `holdExtensionCheckout` become **`priceLine(user, line)`** (`lib/commerce/pricing.ts`, new), which validates one cart line and returns an order line (type, course, product, organisation, bill-to, quantity, unit and total cents, lapsed fee metadata, enrolment ids, months, pools, `access_months`, `refund_percent`) or a reason it can't be bought. It's used to show the cart and at checkout. No line is ever priced in the browser.

- `individual_extension`: today's `ownIndividualEnrolment` + `canExtend` + lapsed fee.
- `org_extension`: today's organisation and course checks per enrolment + lapsed fee per lapsed learner.
- `seats`: `buy_seats` permission, organisation, quantity limits, `seat_price_cents`.
- `hold_extension`: `extendablePools(org, course, action)` at checkout time; fee from settings; a R0 fee never reaches the cart (the button applies it at once, as today).
- Bill-to: organisation-flow lines always take their organisation; personal-flow lines may name the user's own organisation only while they hold `buy_seats`.

`createCheckout`, `holdExtensionCheckout` and `/api/checkout` are removed; their callers add to the cart instead.

### New pure module: `lib/cart-rules.ts` (unit-tested)

No DB calls or `@/` imports, like `lib/access.ts`:
- `MAX_CART_LINES`; `combineLine(cart, line)` (seat quantities add up, extension replaces, duplicates refused).
- `isOrganisationFlow(lineType)`: `seats`, `org_extension`, `hold_extension`.
- `defaultBillTo(user, line)`: the line's organisation for organisation-flow lines; for other lines the user's organisation if they're an admin with `buy_seats`, else personal.
- `canChangeBillTo(user, line)`: only personal-flow lines, only for an admin with `buy_seats`.
- `cartParties(lines)`: the distinct parties in the cart (decides whether the switch and capacity choice are shown).
- `linesToPay(lines, { separate, capacity })`: all lines, or only the chosen capacity's.
- `invoiceGroups(lines)`: lines grouped by party, with totals.
- `mergeCarts(stored, guest)` (enrolment lines only, de-duplicated, capped); `signGuestCart` / `readGuestCart` (HMAC over product ids with an existing server secret).

### `lib/commerce/cart.ts` (new)

- `cartView(user | null, guestCookie)`: lines priced by `priceLine`, each with its issue and party; the parties present; totals per party and overall; whether the user can bill the organisation.
- `addToCart(user | null, line)`: signed-in → `cart_items` via `combineLine`, `bill_to_organisation_id` from `defaultBillTo`; guest → signed cookie (enrolment lines only). Seats, extensions and holds check permission when added and again at checkout.
- `updateCartLine` (seat quantity, extension months, invoiced to for personal-flow lines only), `removeFromCart`.
- `mergeGuestCart(user, cookie)`: after sign-in and register; merged lines take `defaultBillTo`.
- `checkoutCart(user, { separate, capacity }, origin)`: confirmed email required; picks the lines with `linesToPay`; prices them; refuses if any has an issue (says which); calls `create_checkout`; returns signed Payfast fields, or `{ free: true }` if the total is R0.

### `lib/commerce/checkout.ts`

- `checkoutFields(checkout, lines, user, origin)`: `m_payment_id` and `custom_str1` = checkout id; `item_name` = the line's description for one line, else "CDE Academy order ABC123" with the line titles in `item_description` (255 characters max); `cancel_url` = `/cart?cancelled=1`; `return_url` = `/cart?paid=1`.
- `handleItn`: same signature, merchant and validation checks; looks up the **checkout**; compares `amount_gross` with its total; calls `mark_checkout_paid`; `processQueues()` then runs in `after()` as now.
- `assertCanEnrol` stays (used by `priceLine` and seat invites).

### `lib/commerce/invoicing.ts` → `invoiceParty(checkoutInvoice)`

- One Xero invoice per `checkout_invoices` row, with the checkout's lines whose `bill_to_organisation_id` matches; reference = the `checkout_invoices` id (a retry finds it instead of making another); the checkout reference in the description, so two invoices of one payment are easy to find together.
- One line per order using today's descriptions per type (enrolment, "N seats", extension months, hold extension/reinstatement); each order's lapsed-fee line follows its own line.
- Contact and VAT number: the organisation's billing contact and VAT number for an organisation invoice; the person otherwise.
- Each invoice is recorded as paid by Payfast for its own total.
- Receipt: when the checkout's invoices are done, one `paymentReceivedEmail` to the payer listing every line with every invoice attached; an organisation's billing email gets its invoice, as today. If an invoice gives up, the receipt goes with what exists and says the other will follow.

### `lib/commerce/worker.ts`

- Provisioning loop: unchanged, per order.
- Invoicing loop: over `checkout_invoices` of paid checkouts (`invoice_status` not complete, retry due), same backoff, `MAX_ATTEMPTS` and admin email on giving up.
- Admin Retry: "Retry setup" per order line, "Retry invoice" per invoice.

### Refunds, reconciliation, holds

- `refundPartsFor`: unchanged; each order's amount is its share of the shared `pf_payment_id`.
- `attachCredit` and the reconciliation credit notes read `xero_invoice_id` from the order's invoice (its checkout + its `bill_to_organisation_id`), addressed to the same contact; the credit note line is that order's.
- `reconcile.ts` (admin-recorded payments) and the admin's free hold extensions create a one-line checkout directly (no cart), marked paid with the right `payment_method`.
- `applyHoldExtension` is unchanged; the pools are recorded on the order when it's priced at checkout.

### Read models and housekeeping

- Admin Billing (`admin.ts`, `billing.ts`): checkouts with their lines and invoices; invoice status and download per invoice; setup status per line.
- Client portal billing (`organisation.ts`): invoices addressed to the organisation, with their lines (all its seats, learner extensions and holds, plus any admin's own items they chose to invoice to it).
- `purge.ts`: delete abandoned `pending`/`failed` checkouts (and their orders and invoices); remove cart items whose `updated_at` is over **90 days** old; add both to `lib/retention.ts` and the Privacy page's retention list.
- `subject-access.ts`: add checkouts, invoices and cart items; take `pf_payment_id` from the checkout. Account deletion: cart items cascade with the profile.

### API and pages

- **`/api/cart`** (new; in `PUBLIC_PREFIXES` because guests can add enrolments): zod-validated `action`: `add` | `update` | `remove` | `checkout`; `limit(request, "cart", …)`; anything but a guest enrolment `add` requires `viewer()`. `checkout` takes `{ separate, capacity }`.
- **`/cart`** (new public page):
  - Each line: title, details (seats, months, learners), price and fee lines, any issue, editable seat quantity and months, Remove, and who it's invoiced to: fixed "Invoiced to Acme Clinic" on organisation-flow lines; for an organisation admin the **Acme Clinic / <name>** choice on personal-flow lines (organisation by default).
  - Totals: per party and overall.
  - When both parties are present: the **Separate payments** switch (on by default) and, when on, **Check out as: Acme Clinic (organisation) / <name> (personal)** (organisation by default); the lines being paid are highlighted and the Pay button states the amount, e.g. "Pay R12 500 for Acme Clinic".
  - **Pay with Payfast.** Signed out: "Sign in to pay" → `/login?next=/cart`.
  - `?cancelled=1`: "Payment cancelled. Your cart is as you left it." `?paid=1`: what was bought, links to the portals, and what's still in the cart.
- **Header** (`components/chrome.tsx`): cart link with count; `aria-label` "Cart, 2 items".
- **Buttons that used to pay now add to the cart**, then offer **Go to cart**:
  - Course page (`app/courses/[slug]/page.tsx`): "Pay and start" → **Add to cart**.
  - Student portal (`app/student/page.tsx`, `pay-form.tsx`): enrol and extend.
  - Client portal (`client-seats.tsx`, `seat-extend.tsx`): buy seats, extend learners, extend or reinstate a hold.
  - `components/pay-form.tsx` becomes the shared "Add to cart" form (busy state with `useSubmit`, message with `FormStatus`).
- **Sign-in and register:** merge the guest cart.
- **Admin:** the **Courses** tab becomes **Products** (`?tab=products`), with a `Switcher` holding one view, Courses, for now; `?tab=courses` redirects. Billing shows checkouts and their invoices.
- **Emails** (`lib/emails.ts`): one receipt per checkout listing every line, grouped by party; subject "Payment received: CDE Academy order ABC123".

## Tests

**Unit (`tests/cart-rules.test.ts`):** combining (seat quantities add up and cap; a second extension of an enrolment replaces the first; duplicate enrolment refused); `isOrganisationFlow`; `defaultBillTo` (organisation-flow lines → their organisation; others → organisation for an admin with `buy_seats`, personal otherwise); `canChangeBillTo` (never for organisation-flow lines); `cartParties`; `linesToPay` (separate + organisation, separate + personal, together); `invoiceGroups` and totals; guest merge takes enrolment lines only, de-duplicates and caps; the guest cookie rejects a tampered value; line limit.

**Integration (`tests/integration/`):**
1. Two courses in a learner's cart → one checkout, two orders, one invoice to the person; ITN marks all paid; those cart items are gone.
2. Organisation admin, everything left on the default (organisation): seats for two courses + an org extension with a lapsed learner + a hold extension → one payment, one invoice to the organisation's billing contact with its VAT number; seats, extension and hold set up.
3. Mixed cart, separate payments on, capacity organisation → only the organisation's lines are paid and invoiced to it; the personal lines stay in the cart; a second checkout as personal pays them, invoiced to the person.
4. Mixed cart, separate payments off → one payment, two invoices (organisation with VAT number; person) whose totals add up to the payment; one receipt with both attached.
5. An admin's own course set to the organisation → on the organisation's invoice; set to personal → on the admin's invoice.
6. Refused: changing a seats, organisation extension or hold extension line to personal (API and database check); a learner setting a line to an organisation; an admin without `buy_seats`; another organisation's id; an admin who has since lost `buy_seats` (their switchable lines show an issue).
7. TalentLMS fails for one line: that line retries and gives up as today; the others are set up; invoices are unaffected.
8. Xero fails for one of two invoices: that invoice retries with backoff while the other is done; a retry after a lost reply finds the invoice by reference.
9. Duplicate ITN or a parallel worker run changes nothing the second time; an amount mismatch is rejected.
10. A line goes stale in the cart (enrolment refunded; hold window closed): checkout refuses with the line's reason.
11. Refund one line of a mixed, paid-together checkout: partial Payfast refund of the shared payment; credit note against that line's invoice only.
12. Admin-recorded payment and admin free hold extension still work (one-line checkout, no cart).
13. Admin Retry on a line's setup and on one invoice.
14. Cart items not updated for 90 days are removed by the daily purge; newer ones stay.

**Manual, against the Payfast sandbox:** a learner's cart; an organisation cart; a mixed cart paid separately (two checkouts) and together (one); cancel and return; paid return; the ITN arriving before the return; receipts with invoices attached.

## Order of work

1. Migration 032 + types; move invoicing to `checkout_invoices`; every existing payment flow creates a one-line checkout with one invoice. **Ship on its own**: no change users can see; the integration tests prove it. *Done.*
2. Migration 033 + types; products backfill; every course has a product. *Done.*
3. `lib/commerce/pricing.ts` (`priceLine`, extracted from `createCheckout` and `holdExtensionCheckout`); the existing buttons keep working through it. *Done.*
4. `lib/cart-rules.ts` + unit tests. *Done.*
5. `lib/commerce/cart.ts`, `/api/cart`, the `/cart` page (per-line invoiced-to choice, separate payments switch, capacity choice), the header link, guest cart merge. *Done.*
6. Switch every pay button to Add to cart; remove `/api/checkout`, `createCheckout` and `holdExtensionCheckout`; receipt email; Billing by checkout and invoice. *Done.*
7. Admin Products tab and redirect. *Done.* (The tab shows the Courses view directly: a Switcher with one view would be a tab list of one, so it comes with downloads in phase 2.)
8. Integration tests 1–14 (*done*; 6 and 12 cover the free hold and refusals, 7/8/13 were already covered by the worker tests); Payfast sandbox run (*to do*); update CLAUDE.md (order pipeline: checkouts group orders, invoices per party in `checkout_invoices`, every payment through the cart, `/cart` and `/api/cart` public, retention of cart items).

## Done when

- Anyone can add courses to a cart signed out, sign in, pay and be enrolled on each.
- An organisation admin can put seats, learner extensions, a hold extension/reinstatement and their own courses in the cart; organisation-flow lines are always invoiced to the organisation, their own items to the organisation (default) or themselves; and:
  - with **Separate payments** on (default), choose a capacity and pay only those lines, leaving the rest in the cart;
  - with it off, pay everything at once, getting one invoice per party.
- Organisation invoices carry the organisation's billing contact and VAT number; personal invoices are addressed to the person.
- A learner can put an extension in the cart and pay; the lapsed fee shows in the cart and on the invoice.
- A TalentLMS failure on one line doesn't block the others or the invoices; Retry works per line and per invoice.
- Refunding one line refunds part of its payment and raises a credit note on that line's invoice.
- Admin-recorded payments and admin free extensions still work without the cart.
- `npm run lint`, `npm test` and `npm run test:integration` pass; CLAUDE.md is updated.

## Questions still open

None. Ready to start with step 1.
