# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

CDE Academy: a Next.js 15 (App Router, React 19, Tailwind 4) site that sells online courses, delivered through TalentLMS. Hosted on Vercel, data in Supabase (Postgres + Auth). Payments go through PayFast and invoices/credit notes through Xero; prices are in ZAR cents. Email is sent via Resend.

## Commands

```
npm run dev                 # dev server (Turbopack) on :3000
npm run build               # production build
npm run lint                # ESLint
npm test                    # node:test on tests/*.test.ts, run with --experimental-strip-types (no build step)
npm run test:integration    # the order pipeline against the local Supabase (npx supabase start); skips without it
node --experimental-strip-types --test --test-name-pattern="lapsed" tests/domain.test.ts   # single test
npm run create-admin        # creates the first admin from ADMIN_* env vars (needs SUPABASE_SERVICE_ROLE_KEY)
```

Tests import with explicit `.ts` extensions (`../lib/access.ts`) because they run under Node's type stripping, not the Next bundler. Only the pure modules (`lib/access.ts`, `lib/refund-math.ts`, `lib/retry.ts`, `lib/payfast.ts` signing and refund outcomes) are unit-tested; keep business rules that need tests in pure modules like these, free of DB calls and `@/` imports.

`tests/integration/` runs the real `lib/` code against the local database, with TalentLMS, Xero and email faked at `fetch` (`tests/integration/register.mjs` resolves `lib/`'s extensionless imports and stubs `next/server`). It refuses a database that isn't on this machine. It covers the order worker (`processOrder`: provisioning and invoicing apart, retries, duplicates, giving up, admin Retry) and the shared Xero token. Each test makes and deletes its own rows; keep it that way. `lib/` code reached from these tests can't use `@/` imports.

Environment variables are listed in `.env.example`; local values live in `.env.local`. Without the Supabase vars the app still boots: middleware lets public pages through and redirects everything else to `/login`, and `viewer()` returns null.

## Architecture

**Two Supabase clients, used differently.**
- `lib/supabase/server.ts` `authClient()`: anon key + cookies. Used only to find out who is signed in (`supabase.auth.getUser()`).
- `lib/db.ts` `admin()`: service-role client that bypasses RLS. **All data reads and writes go through this.** Authorization is enforced in application code (`viewer()` + `assertRole()` and ownership/organisation checks inside `lib/commerce.ts`), not by RLS. The RLS policies in `001_init.sql` are a select-only backstop in case a query is ever made with a user's key.

**Request flow.** `middleware.ts` gates every route: a `PUBLIC_PREFIXES` allow-list (add new public pages/APIs there), a 15‑minute idle timeout via the `cde_active` cookie (exempt: PayFast ITN and cron), and Supabase session refresh. The cookie holds the time of the last request and lives far longer than the idle window (`lib/activity.ts`); if it expired with the window, an idle session would look new. The middleware also sets a per-request nonce Content-Security-Policy (`lib/csp.ts`); Next.js adds the nonce to its scripts, which is why the root layout calls `connection()` so that every page renders per request. Don't add inline `<script>`s without the nonce (read it from the `x-nonce` request header), and keep new outside hosts in `lib/csp.ts`. Pages are server components with `dynamic = "force-dynamic"` that call `viewer()` and then a `lib/commerce.ts` loader (`studentPortal`, `clientPortal`, `adminHome`). API routes under `app/api/*` validate with zod, call `viewer()`, and dispatch on an `action` field to `lib/commerce.ts` functions; errors become `{ error }` JSON via `jsonError`. A thrown `Error`'s message is shown to the person, so write it for them; wrap database and integration errors with `internal(error, "public message")` (`lib/errors.ts`), whose detail goes to the log only. `await limit(request, bucket, max)` and `await limitBy(key, max)` in `lib/http.ts` rate-limit across all instances through the `rate_limits` table (falling back to memory if the database is unreachable). Build links and Payfast URLs with `appOrigin(request)` (APP_URL, else the request's origin), never from the Host header directly. Browser code reads API replies with `readJson()` (`lib/read-json.ts`), which turns a non-JSON reply into `{ error }`.

**Registration never reveals whether an email is registered.** `/api/auth/register` gives the same reply, after at least the same time, for new and existing emails; an existing account's owner is emailed (`alreadyRegisteredEmail`) and adds portals from their profile. Keep any new error on that path independent of whether the email exists.

**Terms and Privacy acceptance (POPIA).** Registering and accepting a seat need two ticked boxes (`components/legal-checkboxes.tsx`, checked again on the server by `assertLegalTicked`); the accepted versions and times are stored on `profiles`. `lib/legal.ts` holds `TERMS_VERSION`/`PRIVACY_VERSION`: bump one when that page's substance changes, and everyone is asked to accept again by the dialog `ReferralGate` shows in the portals. Keep the Privacy page's list of providers in step with `docs/popia-operators.md` when an integration is added or moves region. Account deletion (`lib/profile.ts deleteAccount`) wipes personal fields, the person's seat rows and, through `eraseDeletedLmsUsers` (retried on each worker pass), their TalentLMS user.

**Two-step sign-in, per role.** `platform_settings.mfa_roles` (Admin by default; changed on the profile's Admin → Authentication, `saveMfaRoles`) lists the roles that need an authenticator code. `viewer()` leaves those roles out of `roles` until the session is at Supabase AAL2, lists them in `mfaHeld`, and sets `mfaPending` ("enrol" or "verify"); `/mfa` (`app/api/auth/mfa`) sets up an authenticator app or takes its code, and each portal page sends a held role there. So every `assertRole(user, "admin")` check needs the code while Admin is in the list, with no extra work. If the setting can't be read, `loadMfaRoles` falls back to Admin. Code that must see the stored roles (for example "the last admin can't leave") reloads them with `loadUser`. An admin can reset someone's lost authenticator from Users. The Privacy page says admins use a code, so Admin stays in the list once the site is live; for testing Admin locally, take it out of the local database's list.

**Personal data housekeeping.** The daily `/api/cron` runs `purgeExpiredData` (`lib/purge.ts`) with the schedule in `lib/retention.ts`; the Privacy page quotes it, so change both together. Log with `forLog(error)` / `redact()` (`lib/redact.ts`), which mask email addresses, never whole error objects. Record access to other people's details (views, downloads, exports) in `audit_log`. `lib/subject-access.ts` builds a person's data export (Profile, or Admin → Users). After a course is completed, `ReferralGate` shows a one-time feedback prompt per completed enrolment (`components/feedback-prompt.tsx`, `lib/feedback.ts`; `course_feedback` holds a row for each answer or skip, comments and testimonial encrypted); the admin Feedback tab has two views, Sources and Course feedback, each laid out to fit one screen without page scrolling (long lists page with `components/paged.tsx`), so keep new content there within that. HPCSA and Nursing Council numbers exist for CPD credits only: the admin CPD tab lists completions for the weekly HPCSA submission (`lib/cpd.ts`), and the worker emails each learner their completion details once (`completion_notified_at`). Procedures: `docs/popia-requests.md`, `docs/popia-incident-response.md`.

**Roles.** `admin`, `client` (an organisation's admin who buys seat pools and invites learners) and `student`. A user can hold several roles (`user_roles`); `/choose-portal` picks between them. `AppUser.organisationId` comes from `organisation_members`.

**PII is encrypted at rest.** `profiles` stores `name_ciphertext`/`email_ciphertext` (AES-256-GCM, `lib/crypto.ts`) plus `email_hash` (HMAC) for lookups. Never query by plaintext email; use `emailHash(normaliseEmail(...))`. So the admin Users search matches an email only in full, and finds names by decrypting the newest 5,000 profiles (`searchPeople` in `lib/commerce/admin.ts`). Tokens (invites, set-password) are stored as `hashToken()` output. The referral free-text answer is encrypted too (`referral_detail_ciphertext`; `openReferralDetail` reads old plain-text answers). Ciphertext carries a key version (`v1:`); to rotate the key follow `scripts/rotate-field-key.ts`, and add any new encrypted column to its list. Replacing `FIELD_ENCRYPTION_KEY` without that procedure makes existing data unreadable.

**Order pipeline (`lib/commerce/`, the core of the app).** `lib/commerce.ts` re-exports the folder's modules (worker, checkout, provisioning, invoicing, refunds, seats, holds, learners, admin read models and so on); import from `@/lib/commerce` outside it, and put a new function in the module for its area.
1. `createCheckout` inserts a `pending` order and returns signed PayFast form fields. Order types: `individual_enrolment`, `seat_purchase`, `individual_extension`, `org_extension`.
2. PayFast POSTs to `/api/payfast/itn` → `handleItn` checks the signature, validates the notification with PayFast, checks the amount, and marks the order `paid` (idempotent). It then runs `processQueues()` in `after()`.
3. `processQueues()` is the single background worker. It also runs in the daily Vercel cron `/api/cron` (`vercel.json`, `Authorization: Bearer $CRON_SECRET`) and every 10 minutes from `/api/cron/queue`, called by pg_cron in Supabase (migration 021; the Hobby plan allows only daily Vercel crons). That route also accepts a token the database generates and checks itself (`queue_cron_token_ok`); the job only runs where the Vault secret `queue_cron_url` is set; every route that runs it has `maxDuration = 300`, matching the lock lease. It provisions paid orders (seat pools, enrolments, extensions + TalentLMS user/enrolment), creates Xero invoices, lapses expired seat invites, revokes LMS access that is due, syncs progress from TalentLMS, and retries credit notes. Each order tracks `provision_status` and `invoice_status` separately (`pending`/`complete`/`failed`, with the last error in `provision_error`/`invoice_error`; write only a step's own columns, never a copy of `metadata`), so a failure in one integration doesn't block the other. A failed step is retried with backoff (`provision_failures`/`provision_retry_at`, `invoice_failures`/`invoice_retry_at`, schedule in `lib/retry.ts`); after `MAX_ATTEMPTS` the worker stops, emails the admins, and waits for Retry on the admin Billing tab (`retryOrder`). Keep new steps idempotent; they will be re-run.

**Access rules** live in `lib/access.ts` (`decideAccess`, `nextEndDate`): every extension, of course access or a seat hold (paid, free or recorded by an admin), moves a running one on from its end date and restarts a lapsed one from today. Extending lapsed course access also adds the profile's lapsed extension admin fee once per learner (`metadata.lapsedEnrolmentIds`/`lapsedFeeCents`; its own Xero invoice line, left out of refunds). An organisation can extend a seat hold only in its last month and reinstate one that has lapsed (`holdStage`, `extendablePools`; each has its own admin fee in the profile, back once paid, admins emailed); admins can do either free at any time from the Seats tab; completion revokes access unless an extension window is open; refunded enrolments can never be reopened or extended. Refunds are split across the original PayFast payments with `lib/refund-math.ts`, and produce a Xero credit note.

**Integrations.** `lib/payfast.ts` (signing must match PayFast's field order and encoding; sandbox URLs by default), `lib/talent.ts` (TalentLMS REST API, throws if unconfigured), `lib/xero.ts` (OAuth tokens kept in the single-row `xero_connections` table, connected through `/api/admin/xero`; one access token is shared by every instance, and only the holder of `xero_try_refresh_lock` refreshes it, because Xero rotates the refresh token on each use), `lib/mailer.ts` (Resend; outside production with no key it just logs the email).

## UI conventions

Use the shared pieces so every page behaves the same:

- **Dialogs:** `Modal` (`components/modal.tsx`), with its size scale and an explicit `dismiss`. For "are you sure?", use `useConfirm()` (`components/confirm-dialog.tsx`), never `window.confirm`. Name the action on its button, and set `destructive` for anything that removes, ends or can't be undone. `ActionForm` takes the same options as `confirm`.
- **Submitting:** `useSubmit()` (`lib/use-submit.ts`) for busy state, network errors and messages, shown with `FormStatus` (`components/ui.tsx`).
- **Money and dates:** `lib/format.ts` (`rands`, `formatDate`, `todaySast`…), always in South African time; no inline `toLocaleDateString`.
- **Choosing one option:** `Segmented` (real radios) inside a form; links with `aria-current` to change page; `Switcher` (tabs) for views within a card; `aria-pressed` only for on/off toggles.
- **Headings:** a card or page-section `h2` is `text-xl font-semibold text-navy`. The profile's sub-page title and the Terms and Privacy sections use `text-2xl`; landing-page sections use `SectionIntro`.
- **Contact address:** `CONTACT_EMAIL` (`lib/legal.ts`), shown on pages as `<ContactEmail />` (a `mailto:` link).
- **Links that open a new tab** carry sr-only text " (opens in a new tab)".

## Database

`lib/database.types.ts` is generated from the schema and types `admin()`, so a misspelt column or a wrong value type fails `tsc`. After a migration, apply it locally and regenerate: `npx supabase migration up`, then `npx supabase gen types typescript --local --schema public > lib/database.types.ts`. `TableUpdate<"orders">`, `DbEnum<...>` and `DbFunction` in `lib/db.ts` name its parts.

Schema changes are SQL files in `supabase/migrations/`, numbered in order (`001_init.sql` holds the schema, RLS policies, the `is_admin()`/`my_org()` helpers, the `platform_settings` row and the seed course). Every new table needs `enable row level security` and a select policy in the same style; `002_api_grants.sql` grants the anon/authenticated roles table access, so RLS is the only thing limiting rows. Singleton tables (`platform_settings`, `xero_connections`) use `id = 1`.

## Before launch

The site is not live yet: production data is test data. At launch, on paid Vercel (Pro) and Supabase plans:

- **Move the 10-minute worker back to Vercel cron.** pg_cron only calls `/api/cron/queue` because Vercel's Hobby plan allows daily crons alone. On Pro:
  1. Add `{ "path": "/api/cron/queue", "schedule": "*/10 * * * *" }` to `vercel.json` and deploy.
  2. In a new migration: `select cron.unschedule('process-queues');`, `drop function public.queue_cron_token_ok(text);`, and delete the Vault secrets `queue_cron_token` and `queue_cron_url` (`delete from vault.secrets where name in (...)`).
  3. Remove `scheduleTokenValid` from `app/api/cron/queue/route.ts` so only `CRON_SECRET` is accepted, and update the worker notes above.
- **Mark the database live:** `update platform_settings set site_live = true where id = 1;`. The test and demo scripts then refuse to run against it (`scripts/live-guard.ts`).
- **Switch Payfast from sandbox to live.** Payfast is in sandbox mode unless `PAYFAST_PROCESS_URL` is set to `https://www.payfast.co.za/eng/process` (ITN validation follows it); set the live `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY` and `PAYFAST_PASSPHRASE` too. Check that Xero, TalentLMS and Resend point at the live accounts, and clear the test data.
