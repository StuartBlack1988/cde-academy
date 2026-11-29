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
          headers: { Authorization: `Basic ${auth}` },
          cache: "no-store",
        })
      : await fetch(url, {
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
}

export async function enrolTalent(userId: string, courseId: string): Promise<void> {
  if (!courseId) throw new Error("Course has no TalentLMS id");
  await call("addusertocourse", { user_id: userId, course_id: courseId, role: "learner" }, "POST");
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

export async function removeFromTalentCourse(userId: string, courseId: string): Promise<void> {
  await call("removeuserfromcourse", { user_id: userId, course_id: courseId }, "POST");
}

export async function setTalentUserActive(userId: string, active: boolean): Promise<void> {
  await call("usersetstatus", { user_id: userId, status: active ? "active" : "inactive" }, "POST");
}

export function talentConfigured(): boolean {
  return configured();
}

export type { TalentUser };
