// Every email the site sends, built on one layout that matches the landing page:
// navy header, white card on the pale blue page, pill-shaped navy buttons.
// All text passed in is plain text and is escaped here, so names and other
// user input can never inject HTML or links into an email.

import { formatDateLong, rands } from "./format.ts";
import { CONTACT_EMAIL } from "./legal.ts";

export type Email = { subject: string; html: string; text: string };

type Block =
  | { kind: "p"; text: string }
  | { kind: "button"; label: string; url: string }
  | { kind: "facts"; rows: [label: string, value: string][] }
  | { kind: "note"; text: string };

const COLOURS = {
  navy: "#234b87",
  ink: "#32373c",
  muted: "#5f6b7a",
  paper: "#f4f8fc",
  line: "#dce6f0",
};
const FONT = "'Segoe UI', Helvetica, Arial, sans-serif";
const CONTACT = CONTACT_EMAIL;

const p = (text: string): Block => ({ kind: "p", text });
const button = (label: string, url: string): Block => ({ kind: "button", label, url });
const facts = (...rows: [string, string][]): Block => ({ kind: "facts", rows });
const note = (text: string): Block => ({ kind: "note", text });

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Emails show money and dates as the site does (lib/format.ts), dates in full. */
export const formatRands = rands;
const formatDate = formatDateLong;

/** The site's address for links, from APP_URL unless the caller knows it from the request. */
function siteUrl(origin?: string): string | null {
  const base = origin || process.env.APP_URL;
  return base ? base.replace(/\/$/, "") : null;
}

function renderBlock(block: Block): string {
  switch (block.kind) {
    case "p":
      return `<p style="margin:0 0 16px;font:16px/1.6 ${FONT};color:${COLOURS.ink};">${escapeHtml(block.text)}</p>`;
    case "note":
      return `<p style="margin:16px 0 0;font:13px/1.5 ${FONT};color:${COLOURS.muted};">${escapeHtml(block.text)}</p>`;
    case "facts":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;border:1px solid ${COLOURS.line};border-radius:12px;border-collapse:separate;">${block.rows
        .map(
          ([label, value], index) =>
            `<tr><td style="padding:10px 14px;font:14px/1.4 ${FONT};color:${COLOURS.muted};${index ? `border-top:1px solid ${COLOURS.line};` : ""}">${escapeHtml(label)}</td><td style="padding:10px 14px;font:600 14px/1.4 ${FONT};color:${COLOURS.ink};text-align:right;${index ? `border-top:1px solid ${COLOURS.line};` : ""}">${escapeHtml(value)}</td></tr>`,
        )
        .join("")}</table>`;
    case "button": {
      const href = escapeHtml(block.url);
      return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 12px;"><tr><td style="border-radius:999px;background:${COLOURS.navy};"><a href="${href}" style="display:inline-block;padding:13px 26px;font:600 15px ${FONT};color:#ffffff;text-decoration:none;border-radius:999px;">${escapeHtml(block.label)}</a></td></tr></table>
<p style="margin:0 0 20px;font:12px/1.5 ${FONT};color:${COLOURS.muted};word-break:break-all;">If the button does not work, copy this link into your browser:<br><a href="${href}" style="color:${COLOURS.navy};">${href}</a></p>`;
    }
  }
}

function renderText(block: Block): string {
  switch (block.kind) {
    case "p":
    case "note":
      return block.text;
    case "facts":
      return block.rows.map(([label, value]) => `${label}: ${value}`).join("\n");
    case "button":
      return `${block.label}: ${block.url}`;
  }
}

function layout(input: {
  subject: string;
  /** The grey preview line most inboxes show after the subject. */
  preview: string;
  heading: string;
  blocks: Block[];
  origin?: string;
}): Email {
  const base = siteUrl(input.origin);
  const wordmark = `<span style="font:700 20px/1.2 ${FONT};color:#ffffff;letter-spacing:-0.01em;">CDE Academy</span>`;
  // Inboxes don't render SVG, so the mark is a PNG served by the site; without a site address, text only.
  const brand = base
    ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="padding-right:10px;vertical-align:middle;"><img src="${escapeHtml(`${base}/brand/mark-on-dark.png`)}" width="34" height="32" alt="" style="display:block;border:0;"></td><td style="vertical-align:middle;">${wordmark}</td></tr></table>`
    : wordmark;
  const footerLinks = base
    ? `<a href="${escapeHtml(`${base}/privacy`)}" style="color:${COLOURS.navy};">Privacy</a> &nbsp;·&nbsp; <a href="${escapeHtml(`${base}/terms`)}" style="color:${COLOURS.navy};">Terms</a> &nbsp;·&nbsp; `
    : "";
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(input.subject)}</title>
</head>
<body style="margin:0;padding:0;background:${COLOURS.paper};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(input.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOURS.paper};">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
<tr><td style="background:${COLOURS.navy};border-radius:16px 16px 0 0;padding:22px 28px;">
${base ? `<a href="${escapeHtml(base)}" style="text-decoration:none;">${brand}</a>` : brand}
<div style="margin-top:6px;font:600 11px/1.2 ${FONT};letter-spacing:0.12em;text-transform:uppercase;color:#c9d7ec;">For health professionals</div>
</td></tr>
<tr><td style="background:#ffffff;border:1px solid ${COLOURS.line};border-top:0;border-radius:0 0 16px 16px;padding:28px;">
<h1 style="margin:0 0 18px;font:600 22px/1.3 ${FONT};color:${COLOURS.navy};">${escapeHtml(input.heading)}</h1>
${input.blocks.map(renderBlock).join("\n")}
</td></tr>
<tr><td style="padding:20px 12px 0;text-align:center;font:12px/1.6 ${FONT};color:${COLOURS.muted};">
${footerLinks}<a href="mailto:${CONTACT}" style="color:${COLOURS.navy};">${CONTACT}</a><br>
© ${new Date().getFullYear()} CDE Academy
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
  const text = [
    input.heading,
    "",
    ...input.blocks.map(renderText).flatMap((line) => [line, ""]),
    "—",
    `CDE Academy · ${CONTACT}`,
    ...(base ? [base] : []),
  ].join("\n");
  return { subject: input.subject, html, text };
}

/**
 * For someone whose details another person gave us (POPIA s 18): who supplied them, why, and where
 * to read the Privacy notice or ask for them to be removed.
 */
function suppliedByNote(by: string, origin?: string): Block {
  const base = siteUrl(origin);
  return note(
    `${by} gave us your name and email address so we could set this up. We use them only to run your CDE Academy account. ${
      base ? `Read how we handle your information at ${base}/privacy.` : "Our Privacy notice is on the CDE Academy website."
    } If you did not expect this, email ${CONTACT} and we will remove your details.`,
  );
}

function loginBlock(origin?: string, label = "Log in"): Block[] {
  const base = siteUrl(origin);
  return base ? [button(label, `${base}/login`)] : [];
}

const portalNames = { admin: "Admin", client: "Organisation", student: "Student" } as const;

// ---- Accounts ----

export type SetPasswordReason = "register" | "reset" | "admin-invite" | "client-admin-invite" | "invite";

type PortalRole = keyof typeof portalNames;

/** "Admin", "Admin and Student", "Admin, Organisation and Student". */
function portalList(roles: PortalRole[]): string {
  const names = roles.map((role) => portalNames[role]);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function setPasswordEmail(input: {
  name: string;
  url: string;
  reason: SetPasswordReason;
  organisation?: string;
  /** People log in with their username, and invited people never chose one, so always show it. */
  username?: string;
  /** For "invite": the portals the person was given. */
  roles?: PortalRole[];
  origin?: string;
}): Email {
  const portals = portalList(input.roles ?? []);
  const plural = (input.roles?.length ?? 0) > 1;
  const copy: Record<SetPasswordReason, { subject: string; heading: string; intro: string }> = {
    register: {
      subject: "Set your CDE Academy password",
      heading: "Welcome to CDE Academy",
      intro: "Your account is ready. Set a password to confirm your email address, then log in.",
    },
    reset: {
      subject: "Set a new CDE Academy password",
      heading: "Set a new password",
      intro: "Someone asked for a new password for your CDE Academy account. Use the button below to choose one.",
    },
    "admin-invite": {
      subject: "You are invited to administer CDE Academy",
      heading: "You have admin access",
      intro: "An administrator added you to CDE Academy. Set a password to confirm your email address, then log in and choose Admin.",
    },
    "client-admin-invite": {
      subject: "You are invited to manage training on CDE Academy",
      heading: "You are an organisation admin",
      intro: `You were added as an organisation admin${input.organisation ? ` for ${input.organisation}` : ""}. Organisation admins buy course seats and invite learners. Set a password to get started.`,
    },
    invite: {
      subject: "You are invited to CDE Academy",
      heading: "Welcome to CDE Academy",
      intro: `An administrator added you to CDE Academy with the ${portals} ${plural ? "portals" : "portal"}${input.organisation && input.roles?.includes("client") ? `, for ${input.organisation}` : ""}. Set a password to confirm your email address, then log in${plural ? " and choose a portal" : ""}.`,
    },
  };
  const chosen = copy[input.reason];
  return layout({
    subject: chosen.subject,
    preview: chosen.intro,
    heading: chosen.heading,
    origin: input.origin,
    blocks: [
      p(`Hello ${input.name},`),
      p(chosen.intro),
      ...(input.username ? [facts(["Your username", input.username])] : []),
      button("Set your password", input.url),
      note(
        input.reason === "reset"
          ? "The link works once and expires after an hour. If you did not ask for this, you can ignore this email: your password stays the same."
          : "The link works once and expires after an hour. If it has expired, use Request a new password on the login page.",
      ),
      ...(input.reason === "admin-invite" || input.reason === "invite"
        ? [suppliedByNote("A CDE Academy administrator", input.origin)]
        : input.reason === "client-admin-invite"
          ? [suppliedByNote(`An organisation admin${input.organisation ? ` at ${input.organisation}` : ""}`, input.origin)]
          : []),
    ],
  });
}

export function passwordSetEmail(origin?: string): Email {
  return layout({
    subject: "Your CDE Academy password was set",
    preview: "Your password was set. You can now log in.",
    heading: "Your password was set",
    origin,
    blocks: [
      p("Your password was set and your email address is confirmed. You can now log in with your username."),
      ...loginBlock(origin),
      note("If you did not do this, use Request a new password on the login page straight away, and tell us at " + CONTACT + "."),
    ],
  });
}

/**
 * Someone registered with an email that already has an account. The register page answers
 * exactly as for a new account, so it never says which emails are registered; this email tells
 * the owner what to do instead.
 */
export function alreadyRegisteredEmail(input: { role: "client" | "student"; username: string; hasRole: boolean; origin?: string }): Email {
  const portal = portalNames[input.role];
  const base = siteUrl(input.origin);
  const next = input.hasRole ? "" : `?next=${encodeURIComponent("/profile?section=portals")}`;
  return layout({
    subject: "You already have a CDE Academy account",
    preview: `Log in as ${input.username}${input.hasRole ? "" : ` to add the ${portal} portal`}.`,
    heading: "You already have an account",
    origin: input.origin,
    blocks: [
      p("Someone just tried to register with this email address, which already has a CDE Academy account."),
      p(
        input.hasRole
          ? `Your account already includes the ${portal} portal, so there is nothing to register. Log in with your username.`
          : `To add the ${portal} portal, log in and choose Portals on your profile.`,
      ),
      facts(["Username", input.username]),
      ...(base ? [button(input.hasRole ? "Log in" : "Log in and add the portal", `${base}/login${next}`)] : []),
      note(`Forgotten your password? Use “Request a new password” on the log-in page. If this wasn't you, you can ignore this email; nothing was changed.`),
    ],
  });
}

/** An administrator gave an existing account more portals. */
export function rolesAddedEmail(input: { roles: PortalRole[]; username: string; organisation?: string; origin?: string }): Email {
  const portals = portalList(input.roles);
  const plural = input.roles.length > 1;
  return layout({
    subject: `The ${portals} ${plural ? "portals were" : "portal was"} added to your CDE Academy account`,
    preview: `Log in as ${input.username} to open ${plural ? "them" : "it"}.`,
    heading: `${portals} ${plural ? "portals" : "portal"} added`,
    origin: input.origin,
    blocks: [
      p(
        `An administrator added the ${portals} ${plural ? "portals" : "portal"} to your account${input.organisation && input.roles.includes("client") ? `, for ${input.organisation}` : ""}. Log in with your existing username and choose a portal.`,
      ),
      facts(["Username", input.username]),
      ...loginBlock(input.origin),
      note(`If you did not expect this, contact ${CONTACT}.`),
    ],
  });
}

export function clientAdminAddedEmail(input: { organisation: string; origin?: string }): Email {
  return layout({
    subject: `You are an organisation admin for ${input.organisation}`,
    preview: "You can now buy seats and invite learners.",
    heading: "You are an organisation admin",
    origin: input.origin,
    blocks: [
      p(`You were added as an organisation admin for ${input.organisation}. You can buy course seats, invite learners and follow their progress.`),
      ...loginBlock(input.origin, "Open the organisation portal"),
    ],
  });
}

export function emailChangeEmail(input: { name: string; url: string; hours: number; origin?: string }): Email {
  return layout({
    subject: "Confirm your new email address",
    preview: "Open the link to finish changing your email.",
    heading: "Confirm your new email address",
    origin: input.origin,
    blocks: [
      p(`Hi ${input.name}, you asked to use this address for your CDE Academy account.`),
      button("Confirm this email address", input.url),
      note(`The link works for ${input.hours} hours. If you did not ask for this, ignore this email and nothing will change.`),
    ],
  });
}

export function emailChangedEmail(input: { newEmail: string; origin?: string }): Email {
  return layout({
    subject: "Your CDE Academy email address was changed",
    preview: "Your account now uses a different email address.",
    heading: "Your email address was changed",
    origin: input.origin,
    blocks: [
      p(`Your CDE Academy account now uses ${input.newEmail}. Emails will go there from now on.`),
      note(`If you did not make this change, contact us straight away at ${CONTACT}.`),
    ],
  });
}

export function accountDeletedEmail(input: { name: string; origin?: string }): Email {
  return layout({
    subject: "Your CDE Academy account was deleted",
    preview: "Your account has been closed and you can no longer log in.",
    heading: "Your account was deleted",
    origin: input.origin,
    blocks: [
      p(`Hi ${input.name}, your CDE Academy account has been deleted as you asked. You can no longer log in, and any course access you had has ended.`),
      p("We keep the payment and invoice records the law requires. Your name, email and registration numbers have been removed from your account."),
      note(`If you did not ask for this, contact us straight away at ${CONTACT}.`),
    ],
  });
}

// ---- Payments and refunds ----

export type ReceiptParty = {
  /** The organisation, or the person. */
  name: string;
  organisation: boolean;
  totalCents: number;
  /** False when its invoice stopped retrying: it follows later. */
  invoiced: boolean;
  lines: { description: string; amountCents: number }[];
};

/** One receipt per payment: every line, grouped by who it's invoiced to, with the invoices attached. */
export function paymentReceivedEmail(input: {
  orderNumber: string;
  totalCents: number;
  parties: ReceiptParty[];
  attachedCount: number;
  portals: ("client" | "student")[];
  /** Downloads were bought: they're in the Library. */
  library?: boolean;
  origin?: string;
}): Email {
  const base = siteUrl(input.origin);
  const several = input.parties.length > 1;
  const late = input.parties.filter((party) => !party.invoiced && party.totalCents > 0);
  const blocks: Block[] = [p("We received your payment. What you bought is being set up and is usually ready within a minute.")];
  for (const party of input.parties) {
    blocks.push(
      ...(several ? [p(`Invoiced to ${party.name}${party.organisation ? "" : " (you)"}`)] : []),
      facts(...party.lines.map((line) => [line.description, formatRands(line.amountCents)] as [string, string]), ...(several ? [["Subtotal", formatRands(party.totalCents)] as [string, string]] : [])),
    );
  }
  blocks.push(facts(["Order", input.orderNumber], ["Amount paid", formatRands(input.totalCents)]));
  if (base) {
    if (input.portals.includes("client")) blocks.push(button("Open the organisation portal", `${base}/client`));
    if (input.portals.includes("student")) blocks.push(button("Open the student portal", `${base}/student`));
    if (input.library) blocks.push(button("Open your Library", `${base}/library`));
  }
  if (input.library) blocks.push(note("Your downloads are in your Library, each a copy licensed to you. A download can't be refunded once you've downloaded it."));
  if (input.attachedCount) blocks.push(note(input.attachedCount === 1 ? "Your invoice is attached to this email." : `Your ${input.attachedCount} invoices are attached to this email.`));
  if (late.length) blocks.push(note(`The invoice for ${late.map((party) => party.name).join(" and ")} is taking longer and will follow by email.`));
  return layout({
    subject: `Payment received: CDE Academy order ${input.orderNumber}`,
    preview: `Thank you. ${formatRands(input.totalCents)} received.`,
    heading: "Thank you for your payment",
    origin: input.origin,
    blocks,
  });
}

export function refundRequestedEmail(input: { amountCents: number; origin?: string }): Email {
  return layout({
    subject: "We received your refund request",
    preview: `Refund request for ${formatRands(input.amountCents)} received.`,
    heading: "Refund request received",
    origin: input.origin,
    blocks: [
      p("We received your refund request. An administrator will review it, and we will email you when it is processed."),
      facts(["Refund amount", formatRands(input.amountCents)]),
      note("Course access stays open until the refund is processed."),
    ],
  });
}

/** To the system notification email (or every admin) when a student asks for a refund. */
export function refundRequestAdminEmail(input: {
  learner: string;
  email: string;
  quote: { courseTitle: string; paidCents: number; adminFeeCents: number; monthsUsed: number; monthPriceCents: number; usageCents: number; refundableCents: number };
  url: string;
}): Email {
  const { quote } = input;
  return layout({
    subject: `Refund request: ${input.learner}, ${quote.courseTitle}`,
    preview: `${input.learner} asked for a refund of ${formatRands(quote.refundableCents)}.`,
    heading: "New refund request",
    blocks: [
      p(`${input.learner} (${input.email}) asked for a refund on ${quote.courseTitle}. Review it on the Refunds page.`),
      facts(
        ["Paid", formatRands(quote.paidCents)],
        ["Admin fee (kept)", formatRands(quote.adminFeeCents)],
        [
          "Months used (kept)",
          `${quote.monthsUsed} × ${formatRands(quote.monthPriceCents)} = ${formatRands(quote.usageCents)}`,
        ],
        ["Refund requested", formatRands(quote.refundableCents)],
      ),
      button("Open refund requests", input.url),
    ],
  });
}

export function refundDeclinedEmail(origin?: string): Email {
  return layout({
    subject: "Your refund request was declined",
    preview: "Course access is unchanged.",
    heading: "Refund request declined",
    origin,
    blocks: [
      p("Your refund request was declined. Course access is unchanged."),
      note(`If you have questions, contact ${CONTACT}.`),
    ],
  });
}

/** `ended`: what the refund ended (course access unless given); "nothing" when access stays. */
export function refundProcessedEmail(input: { amountCents: number; forSomeoneElse: boolean; ended?: "course" | "download" | "nothing"; origin?: string }): Email {
  const ended = input.ended ?? "course";
  return layout({
    subject: "Your refund was processed",
    preview: `${formatRands(input.amountCents)} is on its way back to you.`,
    heading: "Refund processed",
    origin: input.origin,
    blocks: [
      p(
        `A refund of ${formatRands(input.amountCents)} was sent to the card or account you paid with. It can take a few working days to show.`,
      ),
      ...(ended === "download"
        ? [p("The download has left your Library, and your copy has been deleted.")]
        : ended === "course"
          ? [p(input.forSomeoneElse ? "That learner's course access has ended." : "Your course access for this enrolment has ended.")]
          : []),
      facts(["Refund amount", formatRands(input.amountCents)]),
    ],
  });
}

// ---- Seats ----

export function seatInviteEmail(input: {
  learnerName: string;
  courseTitle: string;
  organisation: string;
  link: string;
  hasAccount: boolean;
  acceptBy: string;
  accessMonths: number;
  origin?: string;
}): Email {
  return layout({
    subject: `${input.organisation} has reserved a CDE Academy seat for you`,
    preview: `Accept your seat on ${input.courseTitle} by ${formatDate(input.acceptBy)}.`,
    heading: "A course seat is waiting for you",
    origin: input.origin,
    blocks: [
      p(`Hello ${input.learnerName},`),
      p(
        `${input.organisation} has reserved a seat for you on ${input.courseTitle}. Your ${input.accessMonths === 1 ? "1 month" : `${input.accessMonths} months`} of access start the day you accept.`,
      ),
      facts(["Course", input.courseTitle], ["Accept by", formatDate(input.acceptBy)]),
      button("Accept your seat", input.link),
      note(
        input.hasAccount
          ? "You already have a CDE Academy account with this email. Log in with your existing password, then open this link."
          : "You will choose a username and password when you accept.",
      ),
      note(
        `Once you accept, ${input.organisation} will see your name, email address, progress, completion and access dates for this course. It does not see your password or any other course you take.`,
      ),
      suppliedByNote(input.organisation, input.origin),
    ],
  });
}

/**
 * Sent once when a learner completes a course: what they need for their CPD credits. CDE Academy
 * submits HPCSA credits weekly for learners with an HPCSA number; nurses apply themselves.
 */
export function courseCompletedEmail(input: {
  name: string;
  courseTitle: string;
  completedAt: string;
  cpdPoints: number;
  accreditation: string;
  hpcsaNumber: string;
  nursingNumber: string;
  origin?: string;
}): Email {
  const base = siteUrl(input.origin);
  const rows: [string, string][] = [
    ["Course", input.courseTitle],
    ["Completed", formatDate(input.completedAt)],
    ...(input.cpdPoints ? ([["CEUs", String(input.cpdPoints)]] as [string, string][]) : []),
    ...(input.hpcsaNumber ? ([["HPCSA number", input.hpcsaNumber]] as [string, string][]) : []),
    ...(input.nursingNumber ? ([["Nursing Council number", input.nursingNumber]] as [string, string][]) : []),
  ];
  return layout({
    subject: `You completed ${input.courseTitle}`,
    preview: "Your completion details for CPD credits.",
    heading: "Well done, you finished the course",
    origin: input.origin,
    blocks: [
      p(`Hello ${input.name},`),
      p(`You completed ${input.courseTitle}. Keep this email: it has the details you need for your CPD credits.`),
      facts(...rows),
      ...(input.accreditation ? [p(input.accreditation)] : []),
      p(
        input.hpcsaNumber
          ? "HPCSA: we submit CEUs to the HPCSA every week for learners who completed a course, using the HPCSA number above. You don't need to do anything."
          : "HPCSA: if you are registered with the HPCSA, add your HPCSA number to your profile and we will include you in our next weekly submission.",
      ),
      p("Nursing Council: nurses apply for their CPD points themselves. Use the details in this email when you apply."),
      ...(base ? [button("Open your profile", `${base}/profile`)] : []),
    ],
  });
}

/** Sent to an organisation's admins when a learner on one of its seats asks for more time. */
export function seatExtensionRequestEmail(input: {
  learnerName: string;
  learnerEmail: string;
  courseTitle: string;
  organisation: string;
  accessEndsAt: string;
  progress: number;
  monthPriceCents: number;
  origin?: string;
}): Email {
  const site = siteUrl(input.origin);
  return layout({
    subject: `${input.learnerName} has asked for more time on ${input.courseTitle}`,
    preview: `${input.learnerName} would like you to extend their access.`,
    heading: "A learner has asked for an extension",
    origin: input.origin,
    blocks: [
      p(`${input.learnerName} is on a seat that ${input.organisation} assigned, and has asked for their course access to be extended.`),
      facts(
        ["Learner", `${input.learnerName} (${input.learnerEmail})`],
        ["Course", input.courseTitle],
        ["Progress", `${input.progress}%`],
        [new Date(input.accessEndsAt).getTime() > Date.now() ? "Access ends" : "Access ended", formatDate(input.accessEndsAt)],
        ["Extension price", `${formatRands(input.monthPriceCents)} per month`],
      ),
      ...(site ? [button("Extend in the organisation portal", `${site}/client?tab=seats`)] : []),
      note("Nothing is charged until you pay for the extension in the organisation portal. If you do not want to extend, you can ignore this email."),
    ],
  });
}

/** Sent to someone who tried to do something that is already done (already enrolled or invited). */
export function noticeEmail(input: { subject: string; heading: string; message: string; origin?: string }): Email {
  return layout({
    subject: input.subject,
    preview: input.message,
    heading: input.heading,
    origin: input.origin,
    blocks: [p(input.message)],
  });
}

// ---- Background jobs (admin portal, System tab) ----

export type CrudCounts = { checked: number; created: number; updated: number; deleted: number; flagged: number; failed: number };

function crudFacts(input: { jobLabel: string; runDate: string; status: string; attempt?: number; counts?: CrudCounts }): Block {
  const rows: [string, string][] = [
    ["Job", input.jobLabel],
    ["Date", formatDate(`${input.runDate}T12:00:00Z`)],
    ["Status", input.status],
  ];
  if (input.attempt && input.attempt > 1) rows.push(["Attempt", String(input.attempt)]);
  if (input.counts) {
    const c = input.counts;
    rows.push(
      ["Checked", String(c.checked)],
      ["Updated", String(c.updated)],
      ["Re-enrolled", String(c.created)],
      ["Removed", String(c.deleted)],
      ["Flagged", String(c.flagged)],
      ["Failed", String(c.failed)],
    );
  }
  return facts(...rows);
}

/** Sent to every admin when a background job fails, partly fails or does not run. */
export function crudFailureEmail(input: {
  jobLabel: string;
  /** The run's date in South Africa, YYYY-MM-DD. */
  runDate: string;
  status: "failed" | "partial" | "missed";
  reason: string;
  attempt?: number;
  counts?: CrudCounts;
  /** The first few failures, already in plain words. */
  items?: string[];
  moreItems?: number;
  /** Link to the run in the admin portal's System tab. */
  url: string | null;
}): Email {
  const day = formatDate(`${input.runDate}T12:00:00Z`);
  const failed = input.counts?.failed ?? 0;
  const subject =
    input.status === "missed"
      ? `${input.jobLabel} did not run: ${day}`
      : input.status === "partial"
        ? `${input.jobLabel} finished with ${failed} ${failed === 1 ? "error" : "errors"}: ${day}`
        : `${input.jobLabel} failed: ${day}`;
  const statusLabel = { failed: "Failed", partial: "Finished with errors", missed: "Did not run" }[input.status];
  const items = input.items ?? [];
  return layout({
    subject,
    preview: input.reason,
    heading: input.status === "missed" ? `${input.jobLabel} did not run` : `${input.jobLabel} needs attention`,
    blocks: [
      p(input.reason),
      crudFacts({ jobLabel: input.jobLabel, runDate: input.runDate, status: statusLabel, attempt: input.attempt, counts: input.counts }),
      ...(items.length
        ? [p(`What failed${input.moreItems ? ` (first ${items.length} of ${items.length + input.moreItems})` : ""}:`), ...items.map((item) => p(`• ${item}`))]
        : []),
      ...(input.url ? [button("View in the System tab", input.url)] : []),
      note("The job runs again tonight at midnight. To try now, use Run now on the System tab of the admin portal."),
    ],
  });
}

/** Sent to every admin when a job succeeds after failing earlier the same day. */
export function crudRecoveredEmail(input: { jobLabel: string; runDate: string; attempt?: number; counts?: CrudCounts; url: string | null }): Email {
  const day = formatDate(`${input.runDate}T12:00:00Z`);
  return layout({
    subject: `${input.jobLabel} recovered: ${day}`,
    preview: `${input.jobLabel} ran successfully after the earlier failure.`,
    heading: `${input.jobLabel} recovered`,
    blocks: [
      p(`${input.jobLabel} ran successfully after the earlier failure. Nothing more needs doing.`),
      crudFacts({ jobLabel: input.jobLabel, runDate: input.runDate, status: "Success", attempt: input.attempt, counts: input.counts }),
      ...(input.url ? [button("View in the System tab", input.url)] : []),
    ],
  });
}
