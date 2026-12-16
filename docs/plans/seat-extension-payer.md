# Plan: who extends a seat (organisation, learner, or either)

Status: proposal, December 2026. Builds on [phase-1-cart.md](phase-1-cart.md) (branch `feature/cart-checkout`).

## Goal

For each seat, an organisation chooses who pays for and applies for course access extensions:

| Setting | Organisation portal, Seats table | Learner's portal |
|---|---|---|
| **Organisation** (today's behaviour) | Extend button (`org_extension`, invoiced to the organisation) | "Request extension" (emails the org's admins) |
| **Learner** | No Extend button; shows "Learner extends" | Extend and pay (`individual_extension`, invoiced to the learner) |
| **Either** | Extend button | Both: Extend and pay, and Request extension |

The organisation profile holds the **default** for new seats. Every extension, whoever pays, follows the existing rules unchanged: `nextEndDate` (running access moves on from its end date, lapsed restarts from today), the lapsed extension admin fee once per lapsed learner, refunded or deleted enrolments can never be extended, completion revokes unless an extension window is open.

## Decisions (settled December 2026)

1. **A seat keeps the value it was given.** A new invite copies the organisation's default onto the seat; changing the default later changes only new invites. Rows that exist already are set to **Organisation**, which is what happens today.
2. **Who can change it:** the per-seat setting needs the `buy_seats` permission (it decides who pays). The default needs `org_settings`, like the billing email.
3. **Can be changed at any time**, on invited and accepted seats; not on cancelled or lapsed invites, or refunded/deleted enrolments (nothing to extend).
4. **Extensions are not refundable on request, for anyone.** No refund can be applied for on an extension, whether a learner paid for it or an organisation did, on an org seat or a self-bought course. A refund request on a self-bought course covers the course's own payment only (today it also counts the extensions). An admin can still record a refund against any order from Billing (e.g. a duplicate, below). See Refunds and Legal.
5. **No extension may overlap another's date range.** Each extension covers a date range: from the end date it extends (or today, if access has lapsed) to the new end date. An extension, paid or free, is refused if its range overlaps any other extension of the same enrolment that is paid, being paid, or already granted. Applies to everyone: learner, organisation, and admin free months. See No overlapping extensions.

## Data (migration `033_seat_extension_payer.sql`)

```sql
create type public.extension_payer as enum ('organisation', 'learner', 'either');
alter table public.organisations
  add column default_extension_payer public.extension_payer not null default 'organisation';
alter table public.seat_assignments
  add column extension_payer public.extension_payer not null default 'organisation';
```

The same migration adds the overlap guard (see No overlapping extensions):

```sql
create extension if not exists btree_gist;
alter table public.enrolment_extensions add column period tstzrange;
-- No two extensions of one enrolment, paid or free, may cover the same days.
alter table public.enrolment_extensions
  add constraint enrolment_extensions_no_overlap
  exclude using gist (enrolment_id with =, period with &&);
```

`apply_extension` takes a new `p_period` and stores it on the row. Rows from before this change keep `period` null, which never conflicts.

Stored on `seat_assignments`, not `enrolments`, so it can be set on an invite before it's accepted. An enrolment finds its seat by `(user_id, course_id, status = 'accepted')` and the pool's organisation; add `enrolments.seat_assignment_id` (set in `acceptSeat`, backfilled by that join) so the lookup is direct. No RLS change: both tables already have policies; new columns are covered. Then `npx supabase migration up` and regenerate `lib/database.types.ts`.

## No overlapping extensions

Applies to every extension of course access: `individual_extension`, `org_extension`, cart lines, admin free months (`grantFreeMonths`) and admin-recorded payments, not only "Either" seats. A learner and an organisation, two org admins, two browser tabs, or an admin granting free months while someone pays could otherwise cover the same days twice.

**An extension's range** is `[start, end)`: `start` is the access end date it extends, or today if access has lapsed; `end` is `nextEndDate(start, months)`. This is the range the person was shown when they chose it (the date on the Extend control).

- **Recorded when it's asked for.** A paid extension's range is worked out at checkout and stored on the order: `metadata.periods: { [enrolmentId]: { start, end } }`. A free grant's range is worked out when the admin grants it.
- **Refused if it overlaps one that's taken** (`extensionOverlap(enrolmentId, range)` in `lib/commerce/shared.ts`, used by `createCheckout`, the cart's line check, `grantFreeMonths` and manual payments). The ranges it checks against, for the same enrolment:
  - extensions already **applied**, paid or free (`enrolment_extensions.period`);
  - orders **paid** but not applied yet;
  - orders **pending** that were started in the last 30 minutes (someone is on Payfast's page now). An abandoned checkout stops blocking after that.
  
  Messages name the overlapping dates: "Access is already extended to 14 March 2027 by an extension being applied. Extend from that date once it shows." / "An extension to 14 March 2027 is being paid for. Try again in 30 minutes if it doesn't go through." For an admin's free grant: "<name> already has an extension to 14 March 2027 that is paid but not applied yet. Grant free months after it is applied." On an org extension, name the learner. In the cart this is a line issue that blocks paying.
- **Applied extensions don't block the next one in turn.** Once an extension is applied the end date moves to its `end`, so the next extension starts there and touches without overlapping. Only an extension that's taken but not yet showing in the end date can block.
- **Portals hide the buttons** while an extension is paid or being paid but not applied: the learner's Extend and Request extension, the Seats table's Extend and Admin → Seats' free months. They show "Extension being applied, to <date>" instead.
- **The database is the last guard.** Two extensions taken in the same moment can both pass the check. `apply_extension` stores the range that was asked for, and the exclusion constraint refuses the second. `applyExtension` turns that into `DuplicatePurchase` (the existing class):
  - for a paid order, that enrolment gets nothing, the order is marked failed with the reason, and the admins are emailed once (`notifyDuplicatePurchase`) to refund it from Billing. In an `org_extension` with several learners, the others still apply;
  - for a free grant, the admin sees the message above and nothing is granted.
- **Applying keeps today's dates.** The stored range is the one asked for, so it doesn't overlap the one before it. The new end date is still `nextEndDate` from the end date at the time it's applied. These are equal except after a lapse, when a paid extension applied later starts from the day it's applied, as now.
- **Pure helpers in `lib/access.ts`:** `extensionRange(endsAt, months, now)`, `rangesOverlap(a, b)` (half-open, so touching ranges don't overlap), and `pendingBlocks(createdAt, now)` (the 30-minute window), unit-tested.

Seat **hold** extensions are a different thing (a pool's hold date, not a learner's access) and are not covered here.

## Refunds

- `refundPartsFor` (`lib/commerce/refunds.ts`) stops adding the enrolment's extension orders: a requested refund is worked out from the course's own payment only. `refund-math.ts` is unchanged; its tests that include extensions move to course-only cases.
- `refundOffer` already offers nothing on org seats (`selfPaid`); nothing offers a refund on an extension order.
- Admin Billing: "Record refund" stays available on extension orders (for duplicates and goodwill), with `canEndAccess` false on them, as ending access isn't what an extension refund means.

## The rule (pure, unit-tested)

In `lib/access.ts`:

```ts
export type ExtensionPayer = "organisation" | "learner" | "either";
export function extensionRights(source: "individual" | "org_seat", payer: ExtensionPayer | null) {
  // individual → the learner pays, nothing else.
  // org_seat  → organisation: org extends, learner requests; learner: learner pays;
  //             either: org extends, learner pays or requests.
  return { orgCanExtend, learnerCanPay, learnerCanRequest };
}
```

`canExtend(snapshot)` still applies on top (refunded/deleted is final). Tests in `tests/domain.test.ts` for every source × payer combination.

## Server changes

- **`lib/commerce/shared.ts`:** `extensionPayerFor(enrolment)` reads the seat's value (null for `individual`).
- **`lib/commerce/learners.ts`**
  - `ownIndividualEnrolment` → rename `ownExtendableEnrolment`: allows `org_seat` when `learnerCanPay`; otherwise "Ask your organisation to extend this course".
  - `studentPortal`: `canExtend` and `canRequestExtension` come from `extensionRights`; add `extensionPayer` so the copy can say "Your organisation lets you extend this course yourself".
  - `requestSeatExtension`: refuse when `!learnerCanRequest` ("Extend this course yourself").
- **`lib/commerce/checkout.ts`** (and the cart's line rules in `lib/cart-rules.ts` once the cart lands; put the check in one function both call):
  - `individual_extension`: uses `ownExtendableEnrolment`; the order has `organisation_id = null` and is invoiced to the learner (a personal-flow cart line). Lapsed fee as today.
  - `org_extension`: refuse any enrolment whose seat is `learner` ("<name> extends this course themselves. Change who extends on the Seats tab.").
- **Provisioning:** no change; `applyExtension` already works on any enrolment.
- **`lib/commerce/seats.ts`**
  - `inviteLearner`: copy `organisations.default_extension_payer` onto the new seat.
  - `acceptSeat`: set `enrolments.seat_assignment_id`.
  - New `setSeatExtensionPayer(user, assignmentId, payer)`: `buy_seats`, `seatInOrg`, refuses closed seats, audit log `seat_extension_payer_changed`.
- **`lib/commerce/org-admins.ts`:** `saveDefaultExtensionPayer(user, payer)` with `org_settings`, audit log.
- **`lib/commerce/organisation.ts` `clientPortal`:** each person gets `extensionPayer`; `canExtend` for the Extend button becomes `orgCanExtend && canExtend(...)`. Organisation view gets `defaultExtensionPayer`.
- **`lib/commerce/reconcile.ts`:** a manual `individual_extension` for a learner on an org seat is allowed when the seat permits the learner to pay (today it requires `source = 'individual'`).
- **`lib/commerce/admin.ts`:** `canEndAccess` is false for every extension order (see Refunds); only `individual_enrolment` keeps it.
- **`lib/commerce/provisioning.ts`:** `applyExtension` passes `p_period` (the order's `metadata.periods` entry, or for a free grant the range just checked) and throws `DuplicatePurchase` on the exclusion-constraint violation (see No overlapping extensions). `grantFreeMonths` runs `extensionOverlap` first. Orders paid before this change have no `periods` and apply as today, with a null range.
- **API:** `/api/client` action `extension-payer` `{ assignmentId, payer }`; profile organisation save gets `defaultExtensionPayer` (zod enum). `/api/student` `extend` already exists.

## UI

- **Seats table (`app/client/page.tsx`):** a new **Extensions** column with a compact `Segmented` (Organisation / Learner / Either) per row, saved on change with `useSubmit` and shown with `FormStatus`; read-only text for admins without `buy_seats`, and "—" for closed seats. The Extend button shows only when `orgCanExtend`; for a `learner` seat the actions cell says "Learner extends". Check the table still fits; if not, move the control into a small per-row Modal ("Extension settings").
- **Organisation profile (`app/profile`, Organisation section):** a Panel **Course extensions**: "Who extends a new learner's access by default", `Segmented` with the three options and a sentence for each; "Changes apply to new invites. Change existing seats on the Seats tab."
- **Learner's portal (`app/student/page.tsx`):** Extend and pay and/or Request extension per the rule, with copy naming who pays. The learner's Billing shows their own extension orders already (orders by payer).
- **Seat invite email and the accept page:** one line when the seat is `learner` or `either`: "If you need more time, you can extend your access yourself at R… a month."
- **Admin:** show the seat's setting on Admin → Seats and the person view (read-only; admins already extend free from Seats).

## Legal

`app/terms/page.tsx` changes:
- An organisation can let its learners extend their own access; a learner who pays for an extension of an organisation seat is invoiced personally.
- Extensions are not refundable. The refund section's "what you paid for the course and any extensions you bought for it" becomes the course only, and its worked example drops extensions.
- An extension can't be bought for dates another extension already covers; one paid twice by mistake is refunded by us.

Substance change → bump `TERMS_VERSION` in `lib/legal.ts`. Privacy: no new data or provider; the existing sentence about organisations seeing extensions still holds.

## Tests

- Unit: `extensionRights` table; `extensionRange` (running and lapsed); `rangesOverlap` (overlapping, contained, touching = no overlap); `pendingBlocks`; refund math with course-only parts; `nextEndDate`/lapsed fee unchanged.
- Integration (`tests/integration/`): an `individual_extension` order on an `org_seat` enrolment provisions and invoices to the learner; `org_extension` refused for a `learner` seat; a checkout whose range overlaps a paid-unapplied order, or a pending one under 30 minutes, is refused, and a pending one over 30 minutes doesn't block; a 1-month extension paid but unapplied blocks a 3-month one from the same date; once applied, the next extension (from the new end date) is accepted; two overlapping orders both paid: the first applies, the second fails as a duplicate, admins emailed once, a retry changes nothing; in a two-learner `org_extension` where one overlaps, the other still applies; free months refused while a paid extension is unapplied, and a paid order overlapping a free grant fails as a duplicate.

## Order of work

1. Migration, types, `extensionRights`, period helpers + unit tests.
2. Server rules: checkout/cart (who may extend, overlap check), provisioning and free months, refunds, learners, seats, org settings, reconcile, admin.
3. UI: profile default, Seats column, student portal, invite email/accept page.
4. Terms + `TERMS_VERSION`, CLAUDE.md access-rules note, integration tests.

Land after the cart branch, so extensions get their checks in `cart-rules` once rather than in `createCheckout` and then again.
