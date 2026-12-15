
/** An outside service that hasn't answered by then is treated as down, so a hung call can't hold the worker. */
const OUTBOUND_TIMEOUT_MS = 20_000;
type TalentUser = { id: string };

function configured(): boolean {
  return Boolean(process.env.TALENTLMS_DOMAIN && process.env.TALENTLMS_API_KEY);
}

async function call(
  path: string,
  params: Record<string, string>,
  method: "GET" | "POST",
): Promise<Record<string, unknown>> {
  if (!configured()) throw new Error("TalentLMS is not configured");
  const url = new URL(`https://${process.env.TALENTLMS_DOMAIN}/api/v1/${path}`);
  const auth = Buffer.from(`${process.env.TALENTLMS_API_KEY}:`).toString("base64");
  const response =
    method === "GET"
      ? await fetch(`${url}?${new URLSearchParams(params)}`, {
          signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
          headers: { Authorization: `Basic ${auth}` },
          cache: "no-store",
        })
      : await fetch(url, {
          signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams(params),
          cache: "no-store",
        });
  const json = (await response.json()) as Record<string, unknown> & {
    error?: { message?: string };
  };
  if (!response.ok || json.error) {
    throw new Error(json.error?.message ?? `TalentLMS ${path} failed`);
  }
  return json;
}

export async function ensureTalentUser(input: {
  email: string;
  name: string;
  existingId: string | null;
}): Promise<string> {
  if (input.existingId) return input.existingId;
  const [first, ...rest] = input.name.trim().split(/\s+/);
  const { randomPassword } = await import("./crypto");
  try {
    const created = await call(
      "usersignup",
      {
        first_name: first || "Learner",
        last_name: rest.join(" ") || "Learner",
        email: input.email,
        login: input.email,
        password: randomPassword(),
        restrict_email: "on",
        user_type: "Learner",
      },
      "POST",
    );
    return String(created.id ?? (created as { user_id?: string }).user_id);
  } catch (error) {
    // A retry after a part-finished attempt: the TalentLMS user already exists.
    const found = await findTalentUserByEmail(input.email);
    if (found) return found;
    throw error;
  }
}

async function findTalentUserByEmail(email: string): Promise<string | null> {
  try {
    const user = await call(`users/email:${encodeURIComponent(email)}`, {}, "GET");
    return user.id ? String(user.id) : null;
  } catch {
    return null;
  }
}

export async function enrolTalent(userId: string, courseId: string): Promise<void> {
  if (!courseId) throw new Error("Course has no TalentLMS id");
  try {
    await call("addusertocourse", { user_id: userId, course_id: courseId, role: "learner" }, "POST");
  } catch (error) {
    // Already enrolled from an earlier attempt counts as done.
    if (error instanceof Error && /already/i.test(error.message)) return;
    throw error;
  }
}

export async function talentLoginUrl(userId: string, returnTo: string): Promise<string> {
  const result = await call(
    "userlogin",
    { user_id: userId, logout_redirect: Buffer.from(returnTo).toString("base64") },
    "POST",
  );
  const key = String(result.login_key ?? "");
  if (!key) throw new Error("TalentLMS did not return a login link");
  return key;
}

export async function talentProgress(
  userId: string,
  courseId: string,
): Promise<{ percent: number; completed: boolean }> {
  const result = await call(
    "getuserstatusincourse",
    { user_id: userId, course_id: courseId },
    "GET",
  );
  const percent = Number(result.completion_percentage ?? result.completion_status ?? 0);
  const status = String(result.completion_status ?? "").toLowerCase();
  const completed = status === "completed" || percent >= 100;
  return { percent: Number.isFinite(percent) ? percent : 0, completed };
}

export type TalentSeatState = {
  /** The TalentLMS user's own status is "active". */
  userActive: boolean;
  /** Completion percentage per TalentLMS course id the user is enrolled in. */
  courses: Map<string, number>;
};

/** One call that answers both "is this user active" and "which courses, how far along". */
export async function talentUserState(userId: string): Promise<TalentSeatState> {
  const result = await call(`users/id:${encodeURIComponent(userId)}`, {}, "GET");
  const courses = new Map<string, number>();
  for (const course of (Array.isArray(result.courses) ? result.courses : []) as Record<string, unknown>[]) {
    const percent = Number.parseFloat(String(course.completion_percentage ?? "0"));
    courses.set(String(course.id), Number.isFinite(percent) ? Math.round(percent) : 0);
  }
  return { userActive: String(result.status ?? "").toLowerCase() === "active", courses };
}

/**
 * Everyone on a TalentLMS course, as TalentLMS returns them (instructors included).
 * One call per course; `parseRoster` in lib/lms-sync.ts turns this into learners.
 */
export async function talentCourseUsers(courseId: string): Promise<Record<string, unknown>[]> {
  const result = await call(`courses/id:${encodeURIComponent(courseId)}`, {}, "GET");
  if (!Array.isArray(result.users)) throw new Error(`TalentLMS did not return the learners on course ${courseId}`);
  return result.users as Record<string, unknown>[];
}

export async function removeFromTalentCourse(userId: string, courseId: string): Promise<void> {
  await call("removeuserfromcourse", { user_id: userId, course_id: courseId }, "POST");
}

/**
 * Replaces a TalentLMS user's name, email and login with placeholders and deactivates them, for an
 * account deleted here (POPIA s 24). The record stays so course history counts stay right, but it no
 * longer identifies anyone. Safe to repeat. example.com is reserved, so nothing is ever delivered.
 */
export async function anonymiseTalentUser(userId: string): Promise<void> {
  const placeholder = `deleted-${userId}`;
  await call(
    "edituser",
    { user_id: userId, first_name: "Deleted", last_name: "Learner", email: `${placeholder}@example.com`, login: placeholder },
    "POST",
  );
  await setTalentUserActive(userId, false);
}

export async function setTalentUserActive(userId: string, active: boolean): Promise<void> {
  await call("usersetstatus", { user_id: userId, status: active ? "active" : "inactive" }, "POST");
}

/** For the admin Connections tab: TalentLMS's own site summary. */
export async function talentSiteInfo(): Promise<{ domain: string; users: number | null; courses: number | null }> {
  const info = await call("siteinfo", {}, "GET");
  const count = (value: unknown) => (value === undefined || value === null || value === "" ? null : Number(value));
  return { domain: String(info.domain ?? process.env.TALENTLMS_DOMAIN ?? ""), users: count(info.total_users), courses: count(info.total_courses) };
}

export function talentConfigured(): boolean {
  return configured();
}

export type { TalentUser };
