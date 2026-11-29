type Mail = {
  to: string;
  subject: string;
  html: string;
  attachments?: { filename: string; content: string }[];
};

export async function sendMail(message: Mail): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM ?? "CDE Academy <academy@cdediabetes.co.za>";
  if (!key) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY is not set");
    }
    console.info(`[mail:dev] To ${message.to} — ${message.subject}`);
    return;
  }
  const response = await fetch("https://api.resend.com/emails", {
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
      attachments: message.attachments,
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Email failed (${response.status}): ${detail.slice(0, 300)}`);
  }
}

export function paragraph(text: string): string {
  return `<p style="font-family:Segoe UI,sans-serif;color:#32373c;line-height:1.5">${text}</p>`;
}
