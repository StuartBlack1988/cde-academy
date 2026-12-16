/** Read models for the admin portal: orders, people and seats. */
import { canExtend } from "../access";
import { loadUser, loadUsers } from "../accounts";
import { decryptString, emailHash, normaliseEmail } from "../crypto";
import { admin } from "../db";
import { gaveUp } from "../retry";
import { talentConfigured, type TalentSeatState, talentUserState } from "../talent";
import { orderNumber } from "./checkout";
import { userCourses } from "./learners";
import { type CheckoutInvoice, type Course, coursesById, eachLimited, type Enrolment, invoicesForOrders, type Order, ORDER_KINDS, organisationName, plural, snapshot, withTimeout } from "./shared";

/** For the admin Orders table: when a failed step is tried next, and whether Retry applies. */
function retryState(order: Order, invoice: CheckoutInvoice | undefined): { retryNote: string | null; canRetry: boolean } {
  if (order.status !== "paid") return { retryNote: null, canRetry: false };
  const steps = [
    !order.duplicate_of_enrolment && order.provision_status === "failed"
      ? { failures: order.provision_failures ?? 0, retryAt: order.provision_retry_at ?? null }
      : null,
    invoice?.invoice_status === "failed" ? { failures: invoice.invoice_failures ?? 0, retryAt: invoice.invoice_retry_at ?? null } : null,
  ].filter((step): step is { failures: number; retryAt: string | null } => step !== null);
  if (steps.length === 0) return { retryNote: null, canRetry: false };
  const stopped = steps.find((step) => gaveUp(step.failures));
  if (stopped) return { retryNote: `Stopped retrying after ${stopped.failures} tries.`, canRetry: true };
  const tries = Math.max(...steps.map((step) => step.failures));
  const next = steps.map((step) => step.retryAt).filter((at): at is string => Boolean(at)).sort()[0];
  if (tries === 0 || !next) return { retryNote: "Tried again on the next run.", canRetry: true };
  const when = new Date(next).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return { retryNote: `Failed ${tries} ${tries === 1 ? "time" : "times"}; next try ${when}.`, canRetry: true };
}

/** People listed on the Users tab, newest first. */
const PEOPLE_SHOWN = 100;
/**
 * Names are encrypted, so a name search decrypts the names of this many of the newest
 * profiles and matches in memory. Past this many people, a name search misses older ones
 * (the Users tab says so); email and username searches use the database and see everyone.
 */
const NAME_SEARCH_SCAN = 5000;

/**
 * The profile ids an admin's search matches. An email is matched exactly through its hash
 * (the address itself is encrypted), current or pending; anything else matches part of a
 * username or a name.
 */
async function searchPeople(search: string): Promise<{ ids: string[]; partial: boolean }> {
  if (search.includes("@")) {
    const hash = emailHash(normaliseEmail(search));
    const { data } = await admin().from("profiles").select("id").or(`email_hash.eq.${hash},pending_email_hash.eq.${hash}`).limit(PEOPLE_SHOWN);
    return { ids: (data ?? []).map((row) => row.id), partial: false };
  }
  const needle = search.toLowerCase();
  const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  const [{ data: byUsername }, { data: recent, count }] = await Promise.all([
    admin().from("profiles").select("id").ilike("username", pattern).order("created_at", { ascending: false }).limit(PEOPLE_SHOWN),
    admin().from("profiles").select("id, name_ciphertext", { count: "exact" }).order("created_at", { ascending: false }).limit(NAME_SEARCH_SCAN),
  ]);
  const byName = (recent ?? []).filter((row) => decryptString(row.name_ciphertext).toLowerCase().includes(needle)).map((row) => row.id);
  const ids = [...new Set([...(byUsername ?? []).map((row) => row.id), ...byName])].slice(0, PEOPLE_SHOWN);
  return { ids, partial: (count ?? 0) > NAME_SEARCH_SCAN };
}

/** The admin portal's courses, plus the latest orders and people when the open tab shows them. */
export async function adminHome(parts: { orders?: boolean; people?: boolean; search?: string } = {}) {
  const none = Promise.resolve({ data: [] as { id: string }[] });
  const search = parts.search?.trim().slice(0, 200) ?? "";
  const found = parts.people && search ? await searchPeople(search) : null;
  const [{ data: courses }, { data: orders }, { data: users }] = await Promise.all([
    admin().from("courses").select("*").order("title"),
    parts.orders ? admin().from("orders").select("*").order("created_at", { ascending: false }).limit(100) : none,
    parts.people && !found ? admin().from("profiles").select("id").order("created_at", { ascending: false }).limit(PEOPLE_SHOWN) : none,
  ]);
  // Seat hold extensions are listed on the Seats tab instead.
  const orderViews = parts.orders
    ? await describeOrders(((orders ?? []) as Order[]).filter((order) => order.type !== "hold_extension"), (courses ?? []) as Course[])
    : [];
  const ids = found ? found.ids : (users ?? []).map((row) => row.id);
  const people = parts.people
    ? (await loadUsers(ids)).map((person) => ({
        id: person.id,
        username: person.username,
        name: person.name,
        email: person.email,
        roles: person.roles,
      }))
    : [];
  return { courses: courses ?? [], orders: orderViews, people, searchPartial: found?.partial ?? false };
}

export type AdminOrderView = {
  id: string;
  /** What kind of order, in words, e.g. "Organisational seat purchase". */
  kind: string;
  courseTitle: string;
  /** Seats or months, e.g. "5 seats" or "3 months". */
  quantity: string;
  /** The organisation, for organisation orders. */
  organisation: string | null;
  /** The payment this line was part of; lines of one payment share it. */
  orderNumber: string | null;
  /** Who the line's invoice is addressed to: the organisation, or the payer. */
  invoicedTo: string;
  /** The student it was for (individual orders), or the learners extended (organisation extensions). */
  people: { name: string; email: string }[];
  createdAt: string;
  amountCents: number;
  status: string;
  provisionStatus: string;
  /** Why access couldn't be set up, when it failed (e.g. a duplicate purchase). */
  provisionError: string | null;
  invoiceStatus: string;
  /** Why invoicing failed, when it did. */
  invoiceError: string | null;
  /** When the worker next tries a failed step, or that it has stopped and needs Retry. */
  retryNote: string | null;
  /** A failed step an admin can start again now. */
  canRetry: boolean;
  xeroInvoiceId: string | null;
  /** payfast, eft, cash or other. */
  method: string;
  reference: string | null;
  note: string | null;
  refundedCents: number;
  /** A student's own course or extension, or a download, so a refund can end their access. */
  canEndAccess: boolean;
  /** For a download: whether the buyer has downloaded it (then it isn't refundable), and whether access has ended. */
  download: { downloaded: boolean; revoked: boolean } | null;
  /** Admin-recorded refunds on this order, with their Xero state. */
  recordedRefunds: { id: string; amountCents: number; date: string; method: string; creditStatus: string; creditError: string | null }[];
};

/** Turns orders into rows that say what each was for: the course, the organisation or student, and how many. */
async function describeOrders(orders: Order[], courses: Course[]): Promise<AdminOrderView[]> {
  const titles = new Map(courses.map((course) => [course.id, course.title]));
  const orgIds = [...new Set(orders.flatMap((order) => [order.organisation_id, order.bill_to_organisation_id]).filter((id): id is string => Boolean(id)))];
  const extensionEnrolments = [...new Set(orders.filter((order) => order.type === "org_extension").flatMap((order) => order.metadata?.enrolmentIds ?? []))];
  const orderIds = orders.map((order) => order.id);
  const [{ data: orgs }, { data: enrolments }, { data: recorded }, { data: orderEnrolments }, invoices] = await Promise.all([
    orgIds.length ? admin().from("organisations").select("id, name").in("id", orgIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    extensionEnrolments.length
      ? admin().from("enrolments").select("id, user_id").in("id", extensionEnrolments)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    orderIds.length ? admin().from("order_refunds").select("*").in("order_id", orderIds).order("refunded_at") : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    orderIds.length ? admin().from("enrolments").select("id, order_id").in("order_id", orderIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    invoicesForOrders(orders),
  ]);
  const downloadOrders = orders.filter((order) => order.type === "download_purchase");
  const productIds = [...new Set(downloadOrders.map((order) => order.product_id).filter((id): id is string => Boolean(id)))];
  const [{ data: products }, { data: entitlements }] = await Promise.all([
    productIds.length ? admin().from("products").select("id, title").in("id", productIds) : Promise.resolve({ data: [] as { id: string; title: string }[] }),
    downloadOrders.length
      ? admin().from("entitlements").select("order_id, first_downloaded_at, revoked_at").in("order_id", downloadOrders.map((order) => order.id))
      : Promise.resolve({ data: [] as { order_id: string; first_downloaded_at: string | null; revoked_at: string | null }[] }),
  ]);
  const productTitles = new Map((products ?? []).map((row) => [row.id, row.title]));
  const entitlementOf = new Map((entitlements ?? []).map((row) => [row.order_id, row]));
  const orderOfEnrolment = new Map((orderEnrolments ?? []).map((row) => [row.id as string, row.order_id as string]));
  const { data: requested } = orderEnrolments?.length
    ? await admin().from("refund_requests").select("enrolment_id, amount_cents").in("enrolment_id", [...orderOfEnrolment.keys()]).in("status", ["processed", "processing"])
    : { data: [] as Record<string, unknown>[] };
  const refundedOf = new Map<string, number>();
  const add = (orderId: string | undefined, cents: number) => orderId && refundedOf.set(orderId, (refundedOf.get(orderId) ?? 0) + cents);
  for (const row of requested ?? []) add(orderOfEnrolment.get(row.enrolment_id as string), row.amount_cents as number);
  for (const row of recorded ?? []) add(row.order_id as string, row.amount_cents as number);
  const orgNames = new Map((orgs ?? []).map((org) => [org.id as string, org.name as string]));
  const learnerOf = new Map((enrolments ?? []).map((row) => [row.id as string, row.user_id as string]));
  const users = await loadUsers([...new Set([...orders.map((order) => order.payer_user_id), ...learnerOf.values()])]);
  const usersById = new Map(users.map((user) => [user.id, user]));
  const person = (id: string | undefined) => {
    const found = id ? usersById.get(id) : undefined;
    return found ? { name: found.name, email: found.email } : { name: "Unknown person", email: "" };
  };
  return orders.map((order) => {
    const invoice = invoices.get(order.id);
    const months = order.metadata?.months ?? order.quantity;
    const learners = (order.metadata?.enrolmentIds ?? []).map((id) => learnerOf.get(id)).filter(Boolean) as string[];
    const quantity =
      order.type === "seat_purchase"
        ? plural(order.quantity, "seat")
        : order.type === "org_extension"
          ? learners.length
            ? `${plural(months, "month")} × ${plural(learners.length, "learner")}`
            : plural(months, "month")
          : order.type === "individual_extension" || order.type === "hold_extension"
            ? plural(months, "month")
            : order.access_months
              ? `${plural(order.access_months, "month")} access`
              : "";
    const isOrg = Boolean(order.organisation_id) || order.type === "seat_purchase" || order.type === "org_extension" || order.type === "hold_extension";
    return {
      id: order.id,
      kind: order.type === "manual_payment" ? `Payment: ${order.metadata?.description ?? ""}` : (ORDER_KINDS[order.type] ?? order.type),
      courseTitle: order.type === "download_purchase" ? (productTitles.get(order.product_id ?? "") ?? "Download") : (titles.get(order.course_id ?? "") ?? "Course"),
      quantity,
      organisation: isOrg ? (orgNames.get(order.organisation_id ?? "") ?? "Not recorded") : null,
      orderNumber: order.checkout_id ? orderNumber(order.checkout_id) : null,
      invoicedTo: order.bill_to_organisation_id ? (orgNames.get(order.bill_to_organisation_id) ?? "Organisation") : person(order.payer_user_id).name,
      people: order.type === "org_extension" ? learners.map(person) : isOrg ? [] : [person(order.payer_user_id)],
      createdAt: order.paid_at ?? (order as Order & { created_at: string }).created_at,
      amountCents: order.amount_cents,
      status: order.status,
      provisionStatus: order.provision_status,
      provisionError: order.provision_status === "failed" ? order.provision_error : null,
      // An order shares its invoice with the checkout's other orders billed to the same party.
      invoiceStatus: invoice?.invoice_status ?? "pending",
      invoiceError: invoice?.invoice_status === "failed" ? invoice.invoice_error : null,
      ...retryState(order, invoice),
      xeroInvoiceId: invoice?.xero_invoice_id ?? null,
      method: order.payment_method ?? "payfast",
      reference: order.payment_reference ?? null,
      note: order.note ?? null,
      refundedCents: refundedOf.get(order.id) ?? 0,
      canEndAccess:
        (!order.organisation_id && (order.type === "individual_enrolment" || order.type === "individual_extension")) ||
        (order.type === "download_purchase" && !entitlementOf.get(order.id)?.revoked_at),
      download:
        order.type === "download_purchase"
          ? { downloaded: Boolean(entitlementOf.get(order.id)?.first_downloaded_at), revoked: Boolean(entitlementOf.get(order.id)?.revoked_at) }
          : null,
      recordedRefunds: (recorded ?? [])
        .filter((row) => row.order_id === order.id)
        .map((row) => ({
          id: row.id as string,
          amountCents: row.amount_cents as number,
          date: row.refunded_at as string,
          method: row.method as string,
          creditStatus: row.credit_status as string,
          creditError: (row.credit_error as string | null) ?? null,
        })),
    };
  });
}

/** The admin Users tab's Edit view: who the person is and every course they are or were on. */
/** The person's HPCSA and Nursing Council numbers, for CPD submissions. */
async function registrationNumbers(userId: string): Promise<{ hpcsaNumber: string; nursingNumber: string }> {
  const { data } = await admin().from("profiles").select("hpcsa_number_ciphertext, nursing_number_ciphertext").eq("id", userId).maybeSingle();
  const open = (value: string | null | undefined) => (value ? decryptString(value) : "");
  return { hpcsaNumber: open(data?.hpcsa_number_ciphertext), nursingNumber: open(data?.nursing_number_ciphertext) };
}

export async function adminUserDetail(userId: string) {
  const person = await loadUser(userId);
  if (!person) return null;
  const [courses, orgName] = await Promise.all([
    userCourses(person.id),
    person.organisationId ? organisationName(person.organisationId) : Promise.resolve(undefined),
  ]);
  return {
    user: {
      id: person.id,
      name: person.name,
      username: person.username,
      email: person.email,
      emailConfirmed: person.emailConfirmed,
      roles: person.roles,
      organisationName: orgName ?? "",
      ...(await registrationNumbers(person.id)),
    },
    courses,
  };
}

export type AdminSeat = {
  id: string;
  name: string;
  email: string;
  seatStatus: string;
  courseTitle: string;
  organisationName: string;
  invitedAt: string;
  enrolmentId: string | null;
  accessEndsAt: string | null;
  revokeReason: string | null;
  /** From TalentLMS when it answered, otherwise the last synced value. Null before the seat is taken up. */
  progress: number | null;
  /** Whether TalentLMS has the learner active and enrolled on the course; "unknown" when it could not be asked. */
  lms: LmsStatus;
  canExtend: boolean;
  /** The course's default extra months, used by the free extension button. */
  additionalMonths: number;
};

const SEAT_LIMIT = 200;
const TALENT_LOOKUP_MS = 6000;

/** Every seat ever assigned, newest first, with live TalentLMS status for the people who took one up. */
export async function adminSeats(): Promise<AdminSeat[]> {
  const { data: seats } = await admin()
    .from("seat_assignments")
    .select("*")
    .order("invited_at", { ascending: false })
    .limit(SEAT_LIMIT);
  const rows = seats ?? [];
  if (rows.length === 0) return [];
  const poolIds = [...new Set(rows.map((seat) => seat.seat_pool_id as string))];
  const userIds = [...new Set(rows.map((seat) => seat.user_id as string | null).filter((id): id is string => Boolean(id)))];
  const [{ data: pools }, { data: enrolments }, courses] = await Promise.all([
    admin().from("seat_pools").select("id, organisation_id").in("id", poolIds),
    userIds.length ? admin().from("enrolments").select("*").in("user_id", userIds) : Promise.resolve({ data: [] }),
    coursesById(rows.map((seat) => seat.course_id as string)),
  ]);
  const orgIds = [...new Set((pools ?? []).map((pool) => pool.organisation_id as string))];
  const { data: orgs } = orgIds.length ? await admin().from("organisations").select("id, name").in("id", orgIds) : { data: [] };
  const orgOfPool = new Map((pools ?? []).map((pool) => [pool.id as string, pool.organisation_id as string]));
  const orgName = new Map((orgs ?? []).map((org) => [org.id as string, org.name as string]));
  const enrolmentOf = new Map(((enrolments ?? []) as Enrolment[]).map((row) => [`${row.user_id}:${row.course_id}`, row]));

  const live = await liveLmsStatus(
    rows.map((seat) => (seat.user_id ? enrolmentOf.get(`${seat.user_id}:${seat.course_id}`) : undefined)).filter((row): row is Enrolment => Boolean(row)),
    courses,
    TALENT_LOOKUP_MS,
  );

  return rows.map((seat) => {
    const course = courses.get(seat.course_id as string) as Course;
    const enrolment = seat.user_id ? enrolmentOf.get(`${seat.user_id}:${seat.course_id}`) : undefined;
    const status = enrolment ? live.get(enrolment.id) : undefined;
    const lms: LmsStatus = status?.lms ?? "inactive";
    const progress: number | null = status ? status.progress : null;
    return {
      id: seat.id as string,
      name: decryptString(seat.name_ciphertext as string),
      email: decryptString(seat.email_ciphertext as string),
      seatStatus: seat.status as string,
      courseTitle: course.title,
      organisationName: orgName.get(orgOfPool.get(seat.seat_pool_id as string) ?? "") ?? "",
      invitedAt: seat.invited_at as string,
      enrolmentId: enrolment?.id ?? null,
      accessEndsAt: enrolment?.access_ends_at ?? null,
      revokeReason: enrolment?.revoke_reason ?? null,
      progress,
      lms,
      canExtend: enrolment ? canExtend(snapshot(enrolment, false)) : false,
      additionalMonths: course.additional_months,
    };
  });
}

export type LmsStatus = "active" | "inactive" | "unknown";

/**
 * Live TalentLMS state for each enrolment: one call per TalentLMS user, a few at a time, and
 * never holding the page past `waitMs`. Active means the user is active in TalentLMS and still
 * enrolled on the course. Progress falls back to the last synced figure when TalentLMS is quiet.
 */
export async function liveLmsStatus(
  enrolments: Enrolment[],
  courses: Map<string, Course>,
  waitMs: number,
): Promise<Map<string, { lms: LmsStatus; progress: number; live: boolean }>> {
  const talentIds = [...new Set(enrolments.map((row) => row.talentlms_user_id).filter((id): id is string => Boolean(id)))];
  const states = new Map<string, TalentSeatState | null>();
  if (talentConfigured() && talentIds.length) {
    await withTimeout(
      eachLimited(talentIds, 6, async (id) => {
        states.set(id, await talentUserState(id).catch(() => null));
      }),
      waitMs,
    );
  }
  const result = new Map<string, { lms: LmsStatus; progress: number; live: boolean }>();
  for (const row of enrolments) {
    const course = courses.get(row.course_id);
    let lms: LmsStatus = "inactive";
    let progress = row.progress_percent;
    let live = false;
    if (row.talentlms_user_id && course?.talentlms_course_id) {
      const state = states.get(row.talentlms_user_id);
      if (!state) lms = "unknown";
      else {
        const percent = state.courses.get(course.talentlms_course_id);
        lms = state.userActive && percent !== undefined ? "active" : "inactive";
        if (percent !== undefined) {
          progress = percent;
          live = true;
        }
      }
    }
    result.set(row.id, { lms, progress, live });
  }
  return result;
}
