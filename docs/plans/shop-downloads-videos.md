# Plan: cart, digital downloads and protected webinars

Status: proposal, December 2026. Nothing here is built yet.

## 1. What changes, in one paragraph

CDE Academy goes from "one course, bought one at a time" to a small catalogue of three product kinds: **courses** (delivered by TalentLMS, as now), **digital downloads** (PDFs: Consumer material, Nutritional information) and **webinars** (videos: Journal clubs, Masterclasses). Everything is bought through one **cart** and one Payfast payment. What a person owns lives in a **Library**, which every signed-in account has, whether or not they are also a student or an organisation admin.

## 2. The decisions that shape everything

| # | Decision | Recommendation | Why |
|---|---|---|---|
| D1 | How a cart becomes a payment | One `orders` row per checkout, with an `order_items` row per line | Payfast takes one amount per payment; Xero takes one invoice with many lines; refunds already split by payment |
| D2 | "User" role | Don't store it. Every signed-in account can shop and has a Library. Add a `/library` portal for people with no other role | No role to grant, backfill or forget on register/accept; `student` and `client` get the Library tabs automatically |
| D3 | Where PDFs live | Private Supabase Storage bucket; a copy watermarked to the buyer is made when the order is provisioned | PDFs cannot be locked down; a name on every page is the real deterrent |
| D4 | Where videos live | **Bunny Stream** (decided, see §6d), with signed HLS playback, never Vercel or Supabase Storage | Chunked adaptive streaming, short-lived tokens and optional DRM are their job; Vercel can't stream large files |
| D5 | Preview blur | Blurred images made on the server at upload; the real page never reaches the browser before purchase | A CSS blur is removed in two clicks in dev tools |
| D6 | Which purchases go through the cart first | Individual course enrolments, downloads and webinars. Seat pools and extensions keep their current flows in phase 1 and move in later as cart lines | Extensions and holds carry fee and date rules (`lib/access.ts`) that are tied to a specific pool or enrolment; don't move them at the same time as the cart lands |

## 3. Data model

New migration(s); `orders.course_id` becomes nullable.

```
product_kind      enum: course | download | video
product_category  table: id, kind, name, slug, sort         -- "Consumer material", "Journal club"…; renameable
products          id, kind, category_id, slug, title, summary, description,
                  price_cents, active, sort, cover_path,
                  course_id      (kind = course → existing courses row)
                  file_path      (kind = download → private bucket path)
                  preview_paths  text[]  (blurred page images, public bucket)
                  clear_preview_paths text[] (unblurred, private bucket, shown to owners)
                  video_asset_id, duration_seconds (kind = video)
                  access_months  null = lifetime
carts             user_id pk, updated_at
cart_items        user_id, product_id, quantity (1 for download/video), added_at
order_items       id, order_id, product_id, kind, quantity, unit_amount_cents, amount_cents,
                  title_snapshot, provision_status, provision_error, refunded_cents
entitlements      id, user_id, product_id, order_item_id, granted_at, expires_at, revoked_at,
                  licensed_file_path (download: the buyer's watermarked copy)
download_events   entitlement_id, at, ip_hash           -- limits, abuse spotting, refund rule
video_progress    user_id, product_id, position_seconds, completed_at, updated_at
```

- New `order_type` value `cart`. Old order types keep working; the worker treats an old order as a one-line cart.
- Provisioning moves to the **item** level (`order_items.provision_status`), so a TalentLMS outage holds back the course line but never the PDF or video the person paid for. Downloads and videos provision locally and almost instantly; do them inside `handleItn`'s `after()` and again in the worker (idempotent: unique `(order_item_id)` on `entitlements`).
- Invoice stays at order level: one Xero invoice, one line per item, with an account code or tracking category per product kind so revenue reports split by Courses / Downloads / Webinars.
- Refunds: `refund-math.ts` already splits by Payfast payment; add a per-item cap (`amount_cents - refunded_cents`) and a rule that a download that has been downloaded, or a video watched past N%, is not refundable (shown at checkout, see §7). Refunding a line revokes its entitlement.
- RLS: every new table gets `enable row level security` and a select policy in the `001_init.sql` style (own rows; products readable when `active`).

## 4. Cart and checkout

- **Browse without an account; account needed to pay.** A guest cart lives in a signed cookie (product ids only), merged into `cart_items` on sign-in or register. Register stays as it is (no change to the "never reveal an email" rule).
- `lib/commerce/cart.ts`: `addToCart`, `removeFromCart`, `cartSummary` (prices always re-read from `products`, never trusted from the browser), and `checkoutCart`, which:
  1. re-validates every line (active, not already owned, course not refunded/blocked by `decideAccess`),
  2. inserts the order + items in one transaction (an RPC, so a half-written order can't exist),
  3. returns the signed Payfast fields for the total (`item_name` "CDE Academy order ABC123").
- `handleItn` is unchanged except the amount check compares to the order total and it provisions per item.
- "Buy now" on a product page = a one-line checkout through the same function, so there is only one pipeline.
- Cart icon with count in the header; `/cart` page; owned items show "In your library" instead of "Add to cart".
- Later: discount codes, bundles ("All Journal clubs 2026"), and seat pools as a cart line with a quantity.

## 5. Digital downloads

**Before purchase:** product card and page show the cover plus 2–3 heavily blurred page images (Gaussian blur at low resolution, so nothing is readable even at full zoom), title, page count, summary.

**At upload (admin):** the PDF goes straight from the browser to the private bucket with a signed upload URL (no Vercel body limit). A server job renders the first pages to images, stores a clear version (private) and a blurred version (public). Rendering PDFs needs a library (pdfjs + a canvas, or a small external service); this repo has avoided dependencies so far, so this is a deliberate exception.

**After purchase:**
- Library → Downloads shows clear previews and a Download button.
- Provisioning makes a **per-buyer watermarked copy**: a footer on every page, "Licensed to Jane Smith · jane@… · Order ABC123 · 16 Dec 2026 · Not for distribution", plus the same in the PDF's metadata. Doing this once at provisioning (not on every download) keeps downloads fast and avoids Vercel's ~4.5 MB response limit. Needs `pdf-lib` (or extending `lib/pdf.ts`, which writes new PDFs but can't edit existing ones).
- The Download button calls `/api/library/download/[id]`: checks the entitlement, rate-limits (`limitBy`), records `download_events` and `audit_log`, and redirects to a 60-second signed URL.
- Soft limit (e.g. 10 downloads per item) with an admin alert, rather than a hard block.
- Account deletion: remove the watermarked copies (they contain the person's name and email) in `deleteAccount`; add them to `subject-access.ts` and the Privacy page.

Be honest with the business: once someone has a PDF, nothing technical stops them sharing it. The watermark makes sharing traceable, and the licence makes it actionable.

## 6. Webinars (protected video)

### What "can't be downloaded" can and can't mean

| Layer | Stops | Doesn't stop |
|---|---|---|
| HLS/DASH chunked streaming (the "chunks") | Right-click → Save video | Download tools that stitch HLS segments |
| Signed, short-lived playback tokens tied to the user | Sharing the link; hotlinking from other sites | A signed-in user's own tools during the token's life |
| Segment encryption (AES-128) | Casual segment grabbing | Tools that also fetch the key |
| **DRM** (Widevine / FairPlay / PlayReady) | Download tools; on many devices screen recording shows black | Phone camera pointed at a screen; some desktop capture |
| Visible watermark overlay (name + email, moving every ~30 s) | Nothing directly, but makes any leak traceable | — |
| One stream at a time per account (heartbeat) | Account sharing | — |

Recommendation: launch with **signed HLS + encryption + watermark overlay + one stream at a time**, and turn on DRM if leaks are a real worry or the price is acceptable. Nobody can promise "impossible to record"; DRM plus a traceable watermark is what streaming services use.

### Provider options

| Option | Signed playback | DRM | Notes |
|---|---|---|---|
| **Mux Video** | Yes (JWT) | Yes (add-on) | Best developer experience; Mux Player web component; direct uploads from the admin browser; analytics; US-hosted |
| **Bunny Stream** | Yes (token auth, referrer lock) | MediaCage basic/enterprise | Cheapest per GB; has an African edge; simpler API |
| Cloudflare Stream | Yes (signed tokens) | No full DRM | Cheap, simple; weakest protection of the three |
| Vimeo (private, domain-locked) | Partial | No | Fastest to set up, weakest; links leak |
| DIY (S3 + MediaConvert + CloudFront signed cookies) | Yes | Via a third-party licence server | Most control, most work and upkeep |

Decided: **Bunny Stream** (§6d). In any case: video bytes never pass through Vercel; the admin uploads straight to the provider; the provider's webhook (`/api/video/webhook`, signature-checked, in `PUBLIC_PREFIXES`) marks the asset ready.

### Playback flow

1. `/library/watch/[slug]` (server component) checks the entitlement.
2. Browser asks `/api/video/token` → server re-checks, registers the stream (one per account), returns a playback token valid for ~a few minutes plus a refresh path.
3. Player streams HLS chunks from the provider's CDN; the page overlays the watermark; position is saved to `video_progress` every ~15 s and on pause.
4. CSP (`lib/csp.ts`): add the provider's stream, image and key hosts to `media-src`/`connect-src`/`img-src`.

### The watch page ("YouTube-like", in CDE colours)

- Left/main: player, title, category chip, date of the original session, presenter, description, CPD note if any, downloadable slides if they're sold with it.
- Right rail (stacks below on mobile): the person's purchased webinars grouped **Journal clubs / Masterclasses**, each with thumbnail, duration, a progress bar and a "watched" tick; filter/search box; "Up next" autoplay toggle.
- Below the rail: "More webinars" (not owned) with Add to cart, so the library is also a shop window.
- Keyboard and screen-reader accessible; captions (WebVTT) supported by both providers and worth asking presenters for.

## 6b. Using Cloudflare (researched December 2026)

### What we'd use

| Need | Cloudflare product | Needed? |
|---|---|---|
| Video hosting, encoding, chunked HLS/DASH delivery | **Stream** | Yes |
| Private storage for PDFs, buyers' watermarked copies, preview images | **R2** (S3-compatible API, no egress fees) | Yes (or keep Supabase Storage) |
| Signing playback tokens | Stream signing key, used from our Next.js API on Vercel | No extra product |
| Edge code (Workers) | Workers Paid, $5/mo | No: token signing and PDF watermarking run on Vercel |
| Cloudflare Images (resizing) | Images | No: previews are made once at upload and stored in R2 |
| Moving the domain's DNS / a Pro zone plan | Pro, ~$20–25/mo | No: Stream and R2 work on the Free account |

### Protection with Stream

- `requireSignedURLs: true` on every video, so public watch links and the built-in player don't work without a token; tokens are signed by us with a Stream signing key (no API call per view), short expiry, and downloads left disabled.
- `allowedOrigins` locked to the site's domain(s), so the player won't load on other sites.
- Stream's own watermark profiles are **burned in at upload and the same for every viewer** (good for the CDE logo); the per-viewer name/email watermark is our overlay on the page.
- **Stream has no DRM (Widevine/FairPlay).** Protection stops at signed tokens + origin lock + encryption-in-transit + our watermark + one stream per account. A determined signed-in buyer can still capture the HLS stream with tools. If DRM becomes a must, the video part moves to Mux or Bunny Stream; R2 stays.

### Pricing (USD, list prices)

- **Stream storage:** prepaid, $5 per 1,000 minutes of video stored (file size and resolution don't matter), bought in 1,000-minute blocks. Encoding and ingest are free.
- **Stream delivery:** post-paid, $1 per 1,000 minutes watched, metered in ~4-second segments.
- **R2:** $0.015 per GB-month; $4.50 per million writes, $0.36 per million reads; **no egress fees**. Free every month: 10 GB storage, 1 M writes, 10 M reads.
- Cloudflare bills South African accounts with 15% VAT on top (check on the first invoice).

### Monthly estimates

Assumptions: average recording 60–75 minutes; "watch hours" is per active viewer per month; R18 = $1 (check the current rate).

| | Launch | Growing | Large |
|---|---|---|---|
| Video library | 60 recordings ≈ 3,600 min | 100 recordings ≈ 7,500 min | 150 recordings ≈ 11,250 min |
| Stream storage (blocks) | 4,000 min → **$20** | 8,000 min → **$40** | 12,000 min → **$60** |
| Viewing | 100 viewers × 3 h = 18,000 min → **$18** | 500 × 4 h = 120,000 min → **$120** | 2,000 × 4 h = 480,000 min → **$480** |
| R2 (PDFs + watermarked copies + previews) | ~5 GB → **$0** (free tier) | ~30 GB → **$0.30** | ~100 GB → **$1.35** |
| Subtotal | **$38** | **$160** | **$541** |
| With 15% VAT | $44 ≈ **R790/mo** | $184 ≈ **R3,300/mo** | $622 ≈ **R11,200/mo** |

**R2 vs AWS S3 for the PDFs.** At these volumes both cost less than R50 a month. S3 Standard is about $0.023/GB-month (us-east-1; Cape Town `af-south-1` is a little higher, roughly $0.027), so 100 GB costs about $2.30–2.75 against R2's $1.35. S3 charges for downloads (roughly $0.09/GB, more from Cape Town) after the first 100 GB a month, which is free across the whole AWS account; R2 never charges for downloads. PDF downloads won't come near 100 GB a month for a long time (that's about 20,000 downloads of 5 MB). The real reason to choose S3 would be **POPIA: S3 in Cape Town keeps the watermarked copies (which carry names and emails) in South Africa**; R2 has no African region. Cost alone favours R2, and it keeps everything with one provider alongside Stream. Check AWS prices in its pricing calculator before deciding.

Rules of thumb: storage is the fixed cost (~$1.25/month to keep a 60-minute webinar online at all); viewing costs $0.06 (≈ R1.10) each time someone watches a full hour, so delivery is negligible against a webinar's sale price. Trailers and admin previews count as delivered minutes too.

## 6c. Video provider cost comparison (Cloudflare Stream, Mux, Bunny Stream)

Same three scenarios as §6b (library 3,600 / 7,500 / 11,250 minutes; viewing 18,000 / 120,000 / 480,000 minutes a month). Bunny bills by GB, so assume a 720p webinar ≈ 0.9 GB per hour watched and ≈ 1.8 GB per hour stored (all renditions), stored in two regions ($0.02/GB). Mux counts buffered-but-unwatched segments, so +10% on its delivery. DRM estimate assumes ~45-minute average plays. Excludes VAT (add 15%) and R2 for PDFs (~$0–1.35).

| Monthly, USD | Launch | Growing | Large |
|---|---|---|---|
| **Cloudflare Stream** (no DRM available) | $38 | $160 | $540 |
| **Mux**, basic quality, no DRM | $9 | $44 | $369 |
| **Mux** + DRM ($100/mo + $0.003/play) | $110 | $152 | $501 |
| **Bunny Stream**, Standard network (Africa $0.06/GB), no DRM | $18 | $113 | $439 |
| **Bunny Stream** + MediaCage Enterprise DRM ($99/mo + ~2 licences/play at ≤$0.005) | $121 | $239 | $638 |

In rand with VAT (R18/$): Cloudflare ≈ R790 / R3,300 / R11,200; Mux ≈ R180 / R910 / R7,640 (≈ R2,270 / R3,150 / R10,370 with DRM); Bunny ≈ R380 / R2,330 / R9,080 (≈ R2,510 / R4,940 / R13,200 with DRM).

Pricing used:
- **Mux:** storage ~$0.0024/min/month (basic 720p, less in cold storage after 30/90 days unwatched); delivery first 100,000 min/month free, then ~$0.0008/min falling with volume; basic-quality encoding included; DRM $100/month + $0.003 per play/licence.
- **Bunny Stream:** storage from $0.01/GB per region; CDN $0.06/GB in Middle East & Africa on the Standard network (Volume network $0.005/GB, but few PoPs and probably none in Africa); encoding, player and token security free; MediaCage Basic DRM free (obfuscation, not Widevine/FairPlay); MediaCage Enterprise $99/month + licence fees, ~2 licences per play (video + audio), may renew on long videos; $1/month minimum.
- **Cloudflare Stream:** see §6b.

Conclusion: **Mux** is cheapest at every scale without DRM (its 100,000 free delivery minutes cover launch) and has the cheapest DRM add-on (one charge per play). Bunny is close on bandwidth and could hold the PDFs too (one provider; EU company; check for a Johannesburg storage region), but its DRM costs more per play. Cloudflare Stream is the dearest at scale and has no DRM; it only wins if we want everything on Cloudflare. (Superseded for our low viewing volume: see §6d, Bunny Stream.)

## 6d. Decided: Bunny Stream, no DRM, ~200 hours of Zoom recordings

Decision (December 2026): videos are hosted on **Bunny Stream**, with no DRM for now. The business accepts that a determined buyer could capture a stream, as long as downloading isn't straightforward. Library ≈ 200 hours (12,000 minutes), all Zoom recordings; viewing is expected to be low (a few hours a month). Originals are backed up on the business's Google Drive. PDFs stay on R2.

### Why Bunny

At low viewing, storage decides the cost, and Bunny charges by GB while the others charge by minute:

| Monthly incl. VAT, 200 hours, a few hours watched | Approx. |
|---|---|
| Cloudflare Stream (12 blocks × $5 prepaid) | ≈ R1,250 |
| Mux (12,000 min × $0.0024, less once unwatched) | ≤ R600 |
| **Bunny Stream** (~120–500 GB at $0.01–0.02/GB, viewing ~$0.20) | **≈ R30–210** |
| DIY: encrypted HLS in R2, key from our API | ≈ R40–70, plus build and upkeep |

Reassess if monthly viewing passes ~100,000 minutes (≈ 1,700 hours), where Mux's free delivery allowance makes it competitive. Moving the library is a one-off script.

*Zoom file sizes:* Zoom publishes no figure; size depends on resolution, layout and how much moves on screen. Reports range from ~90 MB/hour (gallery, SD) through ~350–500 MB/hour (720p/1080p, mostly shared slides) to ~1–1.7 GB/hour (1080p speaker view). For 200 hours of talks with slides, expect ~60–240 GB of source video (one video file per meeting; not the gallery/audio/chat extras). Bunny stores its own renditions, so its storage is ~120–500 GB depending on the settings below. Confirm by reading sizes in Zoom → Recordings & Transcripts and uploading 2–3 typical recordings to a Bunny trial library.

*YouTube considered and rejected:* private videos only play for up to 50 invited Google accounts; unlisted videos can be embedded but the video ID is in the page (and behind "Watch on YouTube"), anyone with it can watch and share, it downloads with common tools, and YouTube offers no domain or per-viewer restriction. Playing YouTube streams in our own player breaks its terms and breaks whenever YouTube changes its stream format.

### Bunny library settings

- Renditions **720p and 360p only** (nothing above Zoom's source resolution).
- **Keep original files: off** (originals are on Google Drive), if the library offers it.
- **One storage region** to start; add replication later if playback or resilience needs it.
- **MP4 fallback: off**, so there is no single file to grab.
- **Token authentication on**, with an **allowed-referrer list** of our domain(s).
- Webhook on encode finished → `/api/video/webhook` (signature-checked, in `PUBLIC_PREFIXES`) marks the product's video ready.
- Admin uploads go straight from the browser to Bunny (TUS resumable upload with a server-signed upload signature), never through Vercel.

### "Not straightforward to download": what we switch on

- **Signed playback only:** every HLS URL carries a token we sign on the server per viewer, with a short expiry; a copied link stops working.
- **No MP4 files:** only HLS chunks are served.
- **Referrer lock:** the stream won't play when embedded elsewhere.
- **Our own player** (hls.js in our page, not Bunny's iframe), so the watermark stays visible in full screen; no download control, context menu disabled on the player, picture-in-picture and casting off.
- **Visible watermark overlay** with the viewer's name and email, moving position every ~30 s.
- **One stream at a time per account** (heartbeat to our API; a second device stops the first).
- **Rate limit and audit** token requests; flag accounts that request tokens unusually often.
- CSP (`lib/csp.ts`): add the Bunny CDN hostname to `media-src`, `connect-src` and `img-src`.

This stops right-click saving, link sharing, simple "video downloader" extensions and hotlinking. It does not stop HLS-aware tools used by a signed-in buyer, or screen recording; the watermark makes those leaks traceable.

### Zoom-specific preparation

- **People on screen are personal data (POPIA).** Gallery view shows attendees' faces and names, and the chat may be visible. Prefer recordings in "shared screen with active speaker" layout, crop or blur attendees, and get presenters' written consent to sell their recordings. Check that no case discussion identifies a patient.
- **Trim** the waiting-room minutes and the end before upload; back up the edited version on Google Drive too.
- **Captions:** upload Zoom's cloud-recording transcript (VTT) as the caption track; good for accessibility and search.
- **Bulk import:** a one-off script that creates a Bunny video per recording (Bunny can fetch from a URL), sets the title, collection (Journal clubs / Masterclasses), thumbnail and captions, and writes the `products` rows. Download recordings from Zoom first if its cloud retention would delete them.
- **POPIA operators:** add Bunny (EU company) and Google Drive to `docs/popia-operators.md` and the Privacy page.

## 6e. Monthly running cost with Bunny Stream (full implementation)

Assumptions: 200 hours of Zoom recordings, a few hours watched a month, R18 = $1, 15% VAT on foreign services.

| Item | Low | Expected | High |
|---|---|---|---|
| Bunny Stream: storage (120 GB one region / 300 GB two regions / 500 GB two regions) + ~$0.20 viewing; $1 minimum | $1.40 | $6.20 | $10.20 |
| R2: PDFs, watermarked copies, preview images (within 10 GB free) | $0 | $0 | $0 |
| Backup of original Zoom files: kept on the business's Google Drive (existing storage) | — | — | — |
| Total USD | $1.40 | $6.20 | $10.20 |
| **Total per month, ZAR incl. VAT** | **≈ R30** | **≈ R130** | **≈ R210** |

Vercel, Supabase and Resend are left out: they are platform costs already planned for launch, not costs of this feature. (Supabase Pro's included storage could hold the PDFs instead of R2.)

The Google Drive backup (60–240 GB) holds recordings showing attendees, so keep it in a restricted folder owned by the business account and list Google in `docs/popia-operators.md`.

Not included: TalentLMS, Xero and the domain (existing subscriptions, unchanged by this feature); Payfast transaction fees (a percentage of each sale, per the merchant agreement); one-off costs (development, the lawyer's review of the licence, preparing and uploading the recordings).

## 7. Licence and terms wording (draft for a lawyer)

Not legal advice: have it checked against the Copyright Act 98 of 1978, the Consumer Protection Act and ECTA (especially the cooling-off rules for digital content). Add it to `/terms` as a "Digital content licence" section, bump `TERMS_VERSION`, and add a third tick at checkout when the cart holds a download or webinar: "I accept the Digital content licence and understand downloads and webinars can't be refunded once opened."

> **Digital content licence**
>
> 1. **Ownership.** All downloads, webinars and other digital content sold on CDE Academy ("Content") are owned by CDE Academy or its licensors and are protected by copyright. You buy a licence to use the Content, not the Content itself.
> 2. **Your licence.** When you pay, we give you a personal, non-exclusive, non-transferable, revocable licence to use the Content you bought, for your own professional education and, for patient-facing materials, for use with your own patients or clients in the course of their care.
> 3. **What you may do.** You may keep downloads on your own devices and print copies for your own use. You may show or hand a printed copy of patient-facing material to a patient or client you are treating, for that patient's own use. *(Decision needed: delete this sentence if patient hand-outs are not allowed.)*
> 4. **What you may not do.** You may not, in whole or in part: share, send, upload, post or otherwise make the Content available to anyone else (including colleagues, your practice, employer, students or other professionals); sell, resell, rent or sub-license it; copy it into other materials, websites, courses or presentations; remove or hide the licence watermark or copyright notices; record, capture or download webinars by any means; or share your account or login.
> 5. **One person.** Each licence is for the one person who bought it. A practice or organisation that wants several people to use Content must buy a licence for each person *(or contact us for an organisation licence)*.
> 6. **Watermarks and monitoring.** Downloads are marked with your name, email address and order number, and webinars show your details while they play. We record downloads and viewing to protect the Content.
> 7. **Breach.** If you break this licence, we may end your access to all Content without a refund, and we may take legal action, including for damages.
> 8. **Refunds.** Because digital content can't be returned, downloads are not refundable once downloaded and webinars are not refundable once played, unless the Content is faulty or not as described.

## 8. Admin: Courses tab becomes Products

- Top-level tab **Products** (replaces Courses; `/admin?tab=courses` redirects to `?tab=products&view=courses`, like the earlier tab merges).
- Inside, a `Switcher`: **Courses | Downloads | Webinars**.
  - Courses: the current editor, plus a price field that now lives on the product.
  - Downloads: list grouped by category; add/edit with PDF upload, auto previews (with a "regenerate previews" action), price, category, active, order. Sales count per item.
  - Webinars: list grouped by category; upload straight to the provider with progress, thumbnail pick, presenter, session date, price, access period, active. Views and completion per item.
  - A small Categories editor (rename "Consumer material" etc. later without a code change).
- Billing tab shows order lines; refunds pick lines.

## 9. Portals and roles

- `viewer()` unchanged for roles; every account gets Library access.
- Student and Client portals gain tabs **Library** (Downloads, Webinars) and **Shop**, shown only if the catalogue has active items.
- `/library` is the portal for people with no student/client role; `/choose-portal` lists it; register sends new people there instead of a blank page.
- Purchases are always personal, also for an organisation admin (matches the licence). Organisation-bought downloads/webinars for staff can come later on the seat-pool model.

## 10. Landing page and public catalogue

The site becomes a catalogue with a flagship course, not a single-course page.

- **Header:** Courses · Resources · Webinars · (About) · Cart · Sign in.
- **Hero:** brand-level promise (diabetes education for health professionals), with two actions: "Explore courses" and "Browse resources".
- **Three pillars** under the hero: Courses (accredited, CPD), Resources (patient-ready downloads), Webinars (Journal clubs, Masterclasses), each card linking to its catalogue page.
- Keep How it works, faculty and testimonials, but make How it works describe the account → cart → library journey.
- "Featured" rows: newest webinars, best-selling downloads (blurred previews make good thumbnails).
- **New public pages** (add to `PUBLIC_PREFIXES`): `/courses`, `/resources` and `/resources/[slug]`, `/webinars` and `/webinars/[slug]`, `/cart`. Product pages carry JSON-LD `Product` data for search engines; webinar pages show the thumbnail and an optional short public trailer, never the protected video.

## 11. Integrations, privacy and operations

- **Xero:** item codes per product kind; VAT treatment of digital sales confirmed with the accountant.
- **POPIA:** the video provider (and any PDF-rendering service) are new operators → `docs/popia-operators.md`, the Privacy page provider list, and its region. Send the provider an opaque viewer id, not the name/email (the watermark is drawn by our page, not by the provider). Watermarked PDFs and viewing history go into retention (`lib/retention.ts`), subject access and account deletion.
- **Emails:** order receipt lists all lines with links to the Library; no PDFs attached to emails (that defeats the controls).
- **Costs to estimate:** video storage + delivery minutes (biggest line), DRM if used, storage for PDFs and watermarked copies.
- **Tests:** cart pricing, per-item refund caps and entitlement rules are pure functions → unit tests; extend `tests/integration` for a mixed cart where TalentLMS fails but the download and webinar are still granted.

## 12. Phases

| Phase | Scope | Depends on |
|---|---|---|
| 0 | Decisions below; lawyer on the licence; pick video provider; get pricing | — |
| 1 | `products`, cart, `order_items`, per-item provisioning, Xero lines, per-item refunds; individual course enrolment through the cart; admin Products tab with Courses view | 0 |
| 2 | Downloads: upload, previews, watermarking, Library, licence + checkout tick, terms version bump | 1 |
| 3 | Webinars: provider integration, upload, signed playback, watch page, progress, one-stream rule; DRM optional | 1 |
| 4 | Landing page and public catalogue pages (can run alongside 2–3 once products exist) | 1 |
| 5 | Seat pools and extensions as cart lines, bundles, discount codes, organisation licences | 1 |

## 13. Open questions for the business

1. May practitioners print patient-facing downloads and hand them to their own patients? (Changes clause 3 and possibly the product's value.)
2. Are downloads and webinars lifetime access, or time-limited like courses?
3. Should organisations be able to buy downloads/webinars for their staff now, or later?
4. Is DRM worth its extra cost at launch, or start with signed streaming + watermark?
5. Do webinars carry CPD points (which would need tracking like course completions)?
6. Are any items free (lead magnets) — they'd still need an account and the licence tick?
7. Product names: "Consumer material" / "Nutritional information" / "Resources" vs. "Downloads" in the menu.
