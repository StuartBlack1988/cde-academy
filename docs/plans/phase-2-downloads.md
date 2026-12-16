# Phase 2 implementation plan: digital downloads

Status: plan, December 2026. Builds on phase 1 as built (`docs/plans/phase-1-cart.md`): checkouts group orders, one order per cart line, one invoice per party, every payment through the cart, a `products` row for every course.

## Goal

The site sells PDFs (Consumer material, Nutritional information) alongside its courses. Anyone can browse them with blurred page previews; a signed-in person puts them in the cart with anything else and pays once. Each buyer gets their own copy, watermarked with their name, email and order number, and keeps it for life in a **Library**. Downloads are covered by a digital content licence, accepted with a tick at checkout.

Out of scope: webinars (phase 3), the new landing page (phase 4; this phase adds only a Resources section and its pages), organisation licences for staff, bundles and discount codes.

## Decisions settled (16 December 2026)

| Question | Decision |
|---|---|
| How long a buyer keeps a download | **Lifetime**, for as long as their account exists. No expiry, no extensions. |
| Patient hand-outs | **Allowed**: the buyer may print copies for their own patients, for that patient's own use. Sharing digitally, with colleagues or a practice stays forbidden. |
| Where files live | **Supabase Storage**, private bucket in the existing project (EU, already a POPIA operator). Not Cloudflare R2. |
| Refunds | **Not refundable once downloaded**, unless faulty or not as described. Shown and accepted at checkout. |
| A "user" role | Not stored (as in the original plan, D2). Every signed-in account has a Library; `/library` is the portal for people with no student or client role. |
| Who a download is invoiced to | A personal-flow line: an organisation admin with `buy_seats` can have it invoiced to the organisation (default) or themselves, like a course enrolment. The licence is still for the one person who bought it; the cart says so. |
| Free downloads | Allowed (price R0): they go through the cart and the free checkout path, still need an account and the licence tick. |

Defaults taken (change any before step 1 if they're wrong):

- The public section is called **Resources** (`/resources`), with the categories **Consumer material** and **Nutritional information**, renameable in admin.
- Previews: the first **3 pages**, blurred so nothing is readable at any zoom; owners see them clear.
- **10 downloads** of one item, then the admins are emailed once (a soft limit, never a block).
- A PDF may be up to **50 MB** (Supabase's default per-file limit) and must not be password-protected.

## Two new dependencies

The repo has avoided dependencies. Downloads need two, both pure JavaScript (no native code, so they run on Vercel):

- **pdf-lib** (server): stamps the watermark on every page of an existing PDF and sets its metadata. `lib/pdf.ts` can write new PDFs but not edit existing ones; editing PDFs by hand (object streams, compressed cross-reference tables) isn't worth writing ourselves.
- **pdfjs-dist** (admin's browser only, loaded on demand by the Downloads editor): renders the first pages to images for the previews. Rendering in the admin's browser means the server needs no canvas library, and the blur is applied before the image leaves the admin's machine. Its worker is served from our own origin.

## Design

### Files and buckets

| Bucket | Public | Holds |
|---|---|---|
| `downloads` | No | `originals/<product>.pdf`, `previews/<product>/<n>.jpg` (clear, for owners), `licensed/<user>/<entitlement>.pdf` (each buyer's watermarked copy) |
| `download-previews` | Yes | `<product>/<n>.jpg` (blurred), `<product>/cover.jpg` (optional cover image) |

- **Upload**: the admin's browser asks `/api/admin` for a signed upload URL (`createSignedUploadUrl`) and sends the file straight to Storage, so Vercel's 4.5 MB request limit doesn't apply. Then `finishDownloadUpload` loads it on the server with pdf-lib: refuses anything that isn't a PDF, is encrypted or is over 50 MB, and stores the page count and size.
- **Previews**: the editor renders pages 1–3 with pdf.js, makes a clear JPEG (~1000 px wide) and a blurred one (drawn at ~60 px wide, scaled back up with a strong blur), and uploads both through signed URLs. "Regenerate previews" repeats it.
- **Download**: always a 60-second signed URL to the buyer's own licensed copy, never the original.
- Storage access goes through one module, `lib/storage.ts`, using the service-role client, like every other data access.

### Watermark

Made once per buyer, when the order is provisioned (not on every download, so downloads are instant):

- A footer on every page, small grey text: *Licensed to Jane Smith · jane@example.com · Order ABC123 · 16 Dec 2026 · For your own use and your own patients. Not for distribution.*
- The same in the PDF's metadata (Subject, Keywords).
- Built by a pure function (`watermarkText`, `lib/download-rules.ts`) and stamped by `lib/watermark.ts` (pdf-lib). Idempotent: provisioning that runs again makes the copy again if it's missing, and never makes a second entitlement.

### Entitlements: what someone owns

One row per bought download (`entitlements`), made by provisioning the order. It records the buyer's licensed copy, when they first downloaded it (this decides refunds) and whether it has been revoked (refunded, or the account deleted). Owning a download stops it being added to the cart again.

### Data model: `037_download_enums.sql` and `038_downloads.sql`

- `products` gains: `slug` (unique), `title`, `summary`, `description`, `file_path`, `file_bytes`, `page_count`, `preview_count`, `cover_path`, `updated_at`. A check requires `slug`, `title` and `file_path` for downloads; courses keep their details on `courses` and leave these null.
- Seed the two categories (`product_categories`, kind `download`).
- `order_type` gains `download_purchase`; `orders.course_id` becomes nullable, with a check that only download purchases may have none. Every reader of `orders.course_id` is checked for nulls (receipts, billing, admin, reconcile, subject access).
- `cart_line_type` gains `download`; unique index `cart_download_once (user_id, product_id) where line_type = 'download'`. The organisation-line check already treats it as personal.
- `entitlements`: `id`, `user_id`, `product_id`, `order_id` (unique), `granted_at`, `licensed_path`, `licensed_at`, `first_downloaded_at`, `download_count`, `revoked_at`, `revoke_reason`. Unique `(user_id, product_id) where revoked_at is null`, so one live copy each.
- `download_events`: `entitlement_id`, `at`, `ip_hash` (HMAC, like `email_hash`). For the soft limit and refund disputes.
- `checkouts` gains `licence_version` and `licence_accepted_at`, recorded when a checkout with a download starts.
- RLS on every new table with a select policy in the `001_init.sql` style (own rows; admins).
- Storage: the two buckets, with policies that let nobody but the service role read the private one.

Then regenerate `lib/database.types.ts`.

As built: the two new enum values are in `037_download_enums.sql` on their own, because Postgres won't use an enum value in the transaction that adds it; everything else is `038_downloads.sql`. The private bucket has no storage policies at all (only the service role reaches it); the public bucket needs none to serve files. `Order.course_id` is `string | null`: course-only steps use `courseIdOf(order)`, and the admin notices and a manual refund's credit note name the order with `orderTitle(order)` (the course's title, or the download's).

## Code changes

### Pricing and cart

- `LineRequest` and `CartLine` name the **product**; a course line finds its course through it. `priceLine` gets a `download` case: product active and a download, not already owned, price from `products.price_cents`. Description: the title ("Carb counting guide (PDF)").
- `lib/cart-rules.ts`: `download` is a personal-flow line; combining refuses a second copy ("already in your cart"). Unit tests.
- The guest cart cookie can hold downloads as well as courses (it already holds product ids).
- `checkoutCart` refuses a payment that includes a download unless the licence was ticked, and records it on the checkout.

### Provisioning and the worker

- `provisionOrder` gets a `download_purchase` case: create the entitlement (unique on the order), make the watermarked copy, upload it, set `licensed_at`. A Storage or pdf-lib failure retries with backoff like a TalentLMS failure; it never holds up the other lines or the invoice.
- `handleItn`'s `after()` already runs the worker, so a paid download is normally ready within seconds.

### Invoicing

- A download line goes on its party's invoice with its own account code (`XERO_DOWNLOADS_ACCOUNT_CODE`, falling back to the sales code), so Xero can report downloads apart from courses. VAT as for courses until the accountant says otherwise.
- The receipt lists downloads with a link to the Library; no PDF is ever attached to an email.

### Library

- `lib/commerce/library.ts`: `libraryFor(user)` (owned downloads, newest first, with clear previews), `downloadLink(user, entitlementId, request)`:
  checks the entitlement is the person's and not revoked, `limitBy` per person, makes the licensed copy if it's missing, records `download_events`, `first_downloaded_at` and `download_count`, emails the admins once at the soft limit, and returns a signed URL.
- `/api/library` (`action: "download"`) returns the URL; the page then sends the browser to it.
- `/library`: the Library page for anyone signed in. Student and Client portals get a **Library** tab, shown once the person owns something. `/choose-portal` lists Library for people with no other portal, and a new account with no role lands there.

### Public pages

- `/resources` (grouped by category) and `/resources/[slug]` (cover or blurred first page, the blurred previews, page count, summary, description, price, Add to cart, or "In your Library" for an owner). Added to `PUBLIC_PREFIXES`; a Resources link in the header; `Product` JSON-LD on the item page.
- `AddToCartButton` takes a product line as well as a course line.

### Admin

- Products tab gets two view links (`aria-current`, like Feedback's): **Courses | Downloads**.
- Downloads: list grouped by category (title, price, active, sales), and an editor: title, slug, category, summary, description, price, active, order, the PDF (upload with progress, replaced in place), previews (regenerate), optional cover image. A small categories editor (add, rename, order).
- Replacing a PDF affects new buyers only; existing buyers keep their copy (a "re-issue copies" action can come later).
- Billing: a download order shows "Downloaded" or "Not downloaded". Refunds go through **Record refund** (`recordManualRefund`) after refunding in Payfast; "End access" applies to downloads too (revokes the entitlement, deletes the copy) and the dialog warns when the copy has been downloaded. Buyers don't request download refunds in the app; the Library says to contact us.

### Licence and terms

- `/terms` gets a **Digital content licence** section: the draft in `shop-downloads-videos.md` §7, with clause 3 allowing patient hand-outs and clause 8 as decided. **It's a draft for a lawyer** (Copyright Act, Consumer Protection Act, ECTA cooling-off for digital content) before launch.
- `TERMS_VERSION` bumped, so everyone accepts again through `ReferralGate`.
- At checkout, when the payment includes a download, a third box: *I accept the Digital content licence, and understand a download can't be refunded once I've downloaded it.*

### Privacy and housekeeping

- Licensed copies hold the buyer's name and email: `deleteAccount` deletes them and revokes the entitlements; the subject-access export lists what they own and their download history.
- Retention (`lib/retention.ts` and the Privacy page together): download events kept 2 years; licensed copies while the account exists. Bump `PRIVACY_VERSION` (also covers the cart sentence from phase 1).
- CSP (`lib/csp.ts`): the Supabase origin in `img-src` (public previews) and `connect-src` (admin uploads); `worker-src 'self' blob:` for pdf.js.
- `docs/popia-operators.md`: Supabase Storage added to Supabase's entry.

## Tests

**Unit** (pure modules, no database):
1. `watermarkText`: name, email, order number, date, wording.
2. Download cart rules: personal-flow, can't combine, owned can't be added.
3. Refundability: refundable until first downloaded.
4. `lib/watermark.ts` on a PDF made by `lib/pdf.ts`: page count unchanged, footer text on every page, metadata set; an encrypted PDF is refused.

**Integration** (local Supabase, which includes Storage):
1. Buy a download through the cart and ITN: entitlement made, watermarked copy in the private bucket, receipt names it.
2. A download already owned can't be added; a free download goes through the free path.
3. Mixed cart (course, seats, download) where TalentLMS fails: the download is still granted and invoiced.
4. Download link: the owner gets a signed URL, events counted, first download recorded; someone else and a revoked entitlement are refused; the soft limit emails the admins once.
5. Record refund with End access on a download: entitlement revoked, copy deleted, credit note raised.
6. Account deletion removes the copy and revokes the entitlement.
7. Upload check refuses a non-PDF and an encrypted PDF.

**Manual**: upload a real PDF and check the previews (blurred unreadable, clear for owners), the watermark on every page in a real reader, and a Payfast sandbox purchase.

## Order of work

1. Migrations 037–038, buckets, types; `orders.course_id` nullable and its readers fixed. No visible change. *Done.*
2. `lib/storage.ts`, `lib/watermark.ts` (pdf-lib), `lib/download-rules.ts`, with unit tests. *Done.*
3. Products name the line (`productId` through `LineRequest`, `CartLine`, the guest cookie); the `download` line in pricing and cart rules. *Done.*
4. Provisioning (`download_purchase`), entitlements, invoicing account code, receipt wording. *Done.*
5. Admin Products → Downloads: upload, previews (pdfjs-dist), editor, categories; CSP. *Done.*
6. Public Resources pages and header link; Add to cart for downloads. *Done.*
7. Library: `/library`, portal tabs, download endpoint, soft limit; Choose portal and new accounts. *Done.*
8. Licence section, `TERMS_VERSION`, checkout tick and its record. *Done.*
9. Refunds (End access for downloads), account deletion, subject access, retention, Privacy page, `PRIVACY_VERSION`, POPIA operators. *Done.*
10. Integration tests, CLAUDE.md, manual checks. *Done*, apart from the manual checks on the deployed site (a Payfast sandbox purchase; the watermark in a real reader).

## Done when

- An admin can upload a PDF, see its previews, set a price and category, and publish it.
- Anyone can browse Resources and see blurred previews; nothing readable reaches the browser before purchase.
- A signed-in person can put downloads in the cart with courses and seats, tick the licence, pay once, and download their watermarked copy from the Library within moments.
- An owner can't buy the same download twice; a TalentLMS failure never holds back a download.
- An admin can refund a download, which ends access, and sees whether it was downloaded.
- Account deletion removes the person's copies.
- `npm run lint`, `npm test` and `npm run test:integration` pass; CLAUDE.md is updated.

## Questions still open

- The licence wording needs a lawyer before launch (can be built with the draft).
- Which Xero account code downloads go to, and their VAT treatment (accountant).
- Real PDFs and prices to load before the manual checks.
