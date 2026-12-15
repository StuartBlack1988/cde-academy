# Security compromise (breach) plan

POPIA s 22: when there are reasonable grounds to believe personal information was accessed or acquired by someone unauthorised, we must tell the **Information Regulator** and the **people affected** as soon as reasonably possible.

## Who

| Role | Person | Contact |
|---|---|---|
| Decides and notifies (Information Officer) | TODO | TODO |
| Technical lead (investigates, contains) | TODO | TODO |
| Back-up | TODO | TODO |

## Steps

1. **Contain** (first hour). Depending on what happened:
   - rotate the leaked secret: Supabase service-role key, `FIELD_ENCRYPTION_KEY` (see below), `CRON_SECRET`, the Payfast passphrase, the TalentLMS and Resend API keys, or the Xero connection (disconnect and reconnect);
   - reset two-step sign-in for an affected admin (Admin → Users → Reset two-step sign-in), and remove their Admin role if the account itself is suspect;
   - pause the Vercel deployment if the site itself is compromised.
2. **Scope.** Work out whose information and what kind:
   - `audit_log`: `admin_viewed_person`, `data_exported`, `progress_report_downloaded`, `cpd_report_downloaded`, `signed_in`, `sign_in_failed`, `mfa_*`;
   - Supabase Auth logs and Vercel runtime logs;
   - each operator's own incident notice.
3. **Decide.** If personal information was, or may have been, accessed by someone unauthorised, we notify. When unsure, notify.
4. **Notify the Regulator.** Use the security compromise form on inforegulator.org.za. Include what happened, what information, how many people, what we did, and a contact.
5. **Notify the people affected** by email (or in a way that will reach them): what happened, what it means for them, what they should do (for example, watch for phishing that uses their name), and who to contact. Don't notify only if the Regulator or a law-enforcement agency says doing so would hinder a criminal investigation.
6. **Record and review.** Write up the timeline, the cause and the fixes, and keep it with the request log.

## Operators

Every operator must tell us about a compromise of our data straight away (s 21(2)). Check that each DPA in `docs/popia-operators.md` says so, and keep their security contacts here:

| Operator | Security contact |
|---|---|
| Supabase | security@supabase.io |
| Vercel | security@vercel.com |
| TalentLMS | TODO |
| Xero | TODO |
| Resend | TODO |
| Payfast | TODO |

## The encryption key

`FIELD_ENCRYPTION_KEY` encrypts names, emails, registration numbers and billing emails, and keys the lookup hashes.

- **Where it is:** Vercel environment variables (Production and Preview) and the developers' `.env.local`. Nowhere else: not in the repository, chat or email.
- **Who can read it:** TODO (Vercel team members with access to environment variables).
- **Back-up:** keep one copy in the company password manager. Losing the key makes all encrypted data unreadable.
- **Rotation:** the code has no key version yet (audit finding L3), so changing the key today makes existing data unreadable. Until versioning is added, a leaked key means re-encrypting every row with a new key in a one-off script, with the site in maintenance.
