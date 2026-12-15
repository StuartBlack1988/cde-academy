# Handling POPIA requests from people

People may ask what we hold about them (POPIA s 23), ask for corrections or deletion (s 24), or object to processing (s 11(3)). Requests arrive at Academy@CDEDiabetes.co.za. The Information Officer (`RESPONSIBLE_PARTY` in `lib/legal.ts`) is responsible for each one.

## Steps

1. **Log it.** Add a row to the request log (a shared spreadsheet is enough): date received, who, what they asked, the deadline (**30 days** after receipt), and the outcome.
2. **Confirm who is asking.** Reply to the account's own email address, or ask a question only the account holder can answer. Never send data to an address other than the one on the account.
3. **Do it.**
   - *Access:* Admin → Users → the person → **Download their data**. This is a JSON file of everything in our database, and the download is recorded in the audit log. People can also download it themselves from Profile → Account → Your data. The file lists what TalentLMS, Xero, Payfast and Resend hold too; ask them if the person wants those copies.
   - *Correction:* people change their own name, email and registration numbers on their Profile. Anything else, an admin changes for them.
   - *Deletion:* people delete their own account from Profile → Account. That clears their details here and anonymises their TalentLMS record. Payment records stay for 5 years (tax law); say so in the reply. If they can't delete it themselves (for example, the only organisation admin with active learners), help them hand over first.
   - *Objection:* stop the processing the objection is about unless there is a legal reason not to, and explain the decision.
4. **Reply** within 30 days. If you refuse any part, give the reason and tell them they can complain to the Information Regulator (POPIAComplaints@inforegulator.org.za).
5. **Close the log row** with the date and outcome.

## What runs on its own

- The daily cron (`/api/cron`) applies the retention schedule in `lib/retention.ts`.
- Learners who complete a course get their CPD completion email from the worker.
