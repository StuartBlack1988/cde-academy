import type { Email } from "./emails";
import { redact } from "./errors";
import { CONTACT_EMAIL } from "./legal";

/** An outside service that hasn't answered by then is treated as down, so a hung call can't hold the worker. */
const OUTBOUND_TIMEOUT_MS = 20_000;

type Mail = Email & {
  to: string;
  attachments?: { filename: string; content: string }[];
};

/** Shown to visitors when an email cannot be sent. The details go to the server log only. */
const SEND_FAILED = `We could not send the email just now. Try again in a few minutes, or contact ${CONTACT_EMAIL}.`;

export async function sendMail(message: Mail): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM ?? "CDE Academy <academy@cdediabetes.co.za>";
  if (!key) {
    if (process.env.NODE_ENV === "production") {
      console.error("Email not sent: RESEND_API_KEY is not set", { subject: message.subject });
      throw new Error(SEND_FAILED);
    }
    console.info(`[mail:dev] To ${message.to} — ${message.subject}\n${message.text}`);
    return;
  }
  const response = await fetch("https://api.resend.com/emails", {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
      attachments: message.attachments,
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    console.error(`Email failed (${response.status})`, { subject: message.subject, detail: redact(detail.slice(0, 500)) });
    throw new Error(SEND_FAILED);
  }
}
