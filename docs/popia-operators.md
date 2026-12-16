# POPIA operator and transborder register

Every outside service that receives personal information (an "operator", POPIA s 21), what it receives, where, and the basis for any transfer outside South Africa (s 72). The table on the Privacy page (`app/privacy/page.tsx`, `RECIPIENTS`) must match this file. Update both when you add a service or a service changes region.

**Before launch, each row needs a signed operator agreement (DPA) and the open items checked.** Most providers offer a standard DPA you accept in their dashboard or by request. File a copy and fill in the date.

| Operator | Receives | Region | Transfer basis (s 72) | DPA signed | Open items |
|---|---|---|---|---|---|
| **Supabase** (database, login, file storage) | All personal information; names, emails, registration numbers and billing emails are encrypted before storage. Plaintext email in Supabase Auth. Storage holds each buyer's watermarked copy of a download (name, email and order number on every page), in a private bucket. | `eu-west-1`, Ireland (checked 2026-12-15) | s 72(1)(a): EU GDPR; s 72(1)(b) contract necessity; Supabase DPA | ☐ | Accept the Supabase DPA (dashboard → Organisation → Legal). Confirm Auth log retention. |
| **Vercel** (hosting) | All requests in transit, IP addresses, runtime logs | Functions pinned to `dub1`, Dublin (`vercel.json`); edge network worldwide; Vercel Inc., US | s 72(1)(a) and (b); Vercel DPA with SCCs | ☐ | Accept the Vercel DPA. Keep runtime log retention at the minimum. |
| **TalentLMS** (Epignosis) | Learner name, email (as login), progress, completion | **Check** the hosting region for our TalentLMS domain | s 72(1)(b): needed to deliver the course; Epignosis DPA | ☐ | Confirm the region with TalentLMS and update the Privacy page. Confirm `edituser` anonymisation works on our plan (it runs on account deletion). |
| **HPCSA** (recipient, not an operator) | Name, HPCSA number, course and CEUs of learners who completed a course, in the weekly CEU submission (Admin → CPD) | South Africa | Not a transfer | n/a | Record how the weekly submission is sent, and who sends it. |
| **Payfast** | Payer name, email, amount; card data handled by Payfast only | South Africa | Not a transfer | ☐ | Check that the merchant agreement covers operator duties (s 21). |
| **Xero** | Contact name, billing email, VAT number, invoices, credit notes | US (AWS) | s 72(1)(b) and (a); Xero DPA | ☐ | Accept the Xero DPA. |
| **Resend** | Recipient email, message bodies (including one-time links) | US | s 72(1)(b); Resend DPA with SCCs | ☐ | Accept the Resend DPA. Set the shortest log or message retention available (Resend dashboard → Settings). |

## Also required by POPIA, outside the code

- **Information Officer** registered with the Information Regulator (s 55, regulation 4). Fill in `RESPONSIBLE_PARTY` in `lib/legal.ts`; the Privacy page shows it.
- **PAIA manual** (PAIA s 51), available on request. The Privacy page says so.
- **Breach procedure** (s 22): who decides, who tells the Regulator and the people affected, and how. See `docs/popia-incident-response.md`. Requests from people: `docs/popia-requests.md`.
- **Testimonials** (s 11): the home page quotes people by name and profession (seeded in `001_init.sql`). Keep each person's written consent on file, and remove a quote when they ask.
- **Marketing** (s 69): every email the site sends today is about the person's own account, course or purchase. Before sending newsletters or course promotions, add an opt-in (unticked by default) with the time it was given, send only to people who opted in (or customers, about similar courses, with an opt-out offered when they bought), and put an unsubscribe link in every message.
- **No health information** (s 26): learners are health professionals and nothing records their own health. Review any new free-text field ("Tell us about yourself") before adding it.
