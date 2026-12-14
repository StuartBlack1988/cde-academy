import Link from "next/link";
import { redirect } from "next/navigation";
import { PortalHeader, PublicFooter, labels } from "@/components/chrome";
import { Completion, seatDate } from "@/components/seats";
import { StatusBadge, TableWrap } from "@/components/ui";
import { profileOverview } from "@/lib/commerce";
import { viewer } from "@/lib/http";

export const dynamic = "force-dynamic";

/** The signed-in person's profile, opened from their name in the header. One section per role they hold. */
export default async function ProfilePage() {
  const user = await viewer();
  if (!user) redirect("/login");
  const { courses, organisation } = await profileOverview(user);
  const isAdmin = user.roles.includes("admin");
  const isClient = user.roles.includes("client");
  const isStudent = user.roles.includes("student");

  return (
    <>
      <PortalHeader title="Your profile" name={user.name} roles={user.roles} />
      <main id="main" className="mx-auto grid max-w-4xl gap-4 px-4 py-8">
        <section className="card grid gap-3" aria-labelledby="account-heading">
          <h2 id="account-heading" className="text-xl font-semibold text-navy">
            Account
          </h2>
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
            <dt className="text-ink/70">Name</dt>
            <dd>{user.name}</dd>
            <dt className="text-ink/70">Username</dt>
            <dd>{user.username}</dd>
            <dt className="text-ink/70">Email</dt>
            <dd className="break-all">
              {user.email}
              {user.emailConfirmed ? null : <span className="text-ink/70"> (not confirmed yet)</span>}
            </dd>
            <dt className="text-ink/70">Portals</dt>
            <dd>{user.roles.map((role) => labels[role]).join(", ")}</dd>
          </dl>
          <p className="text-sm">
            <Link href="/forgot-password">Change your password</Link>
          </p>
        </section>

        {isAdmin ? (
          <section className="card grid gap-3" aria-labelledby="admin-heading">
            <h2 id="admin-heading" className="text-xl font-semibold text-navy">
              Admin
            </h2>
            <p>You manage this site: courses, orders, seats, refunds, users, the TalentLMS sync and settings.</p>
            <p>
              <Link href="/admin" className="btn secondary no-underline">
                Open the Admin portal
              </Link>
            </p>
          </section>
        ) : null}

        {isClient ? (
          <section className="card grid gap-3" aria-labelledby="organisation-heading">
            <h2 id="organisation-heading" className="text-xl font-semibold text-navy">
              Organisation
            </h2>
            {organisation ? (
              <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
                <dt className="text-ink/70">Organisation</dt>
                <dd>{organisation.name}</dd>
                <dt className="text-ink/70">Billing email</dt>
                <dd className="break-all">{organisation.billingEmail || <span className="text-ink/60">Not set (invoices go to you)</span>}</dd>
                <dt className="text-ink/70">Organisation admins</dt>
                <dd>{organisation.admins.map((person) => (person.id === user.id ? `${person.name} (you)` : person.name)).join(", ")}</dd>
                <dt className="text-ink/70">Seats bought</dt>
                <dd>{organisation.seatsPurchased}</dd>
                <dt className="text-ink/70">Seats still to assign</dt>
                <dd>{organisation.seatsLeft}</dd>
              </dl>
            ) : (
              <p>Your account is not linked to an organisation yet.</p>
            )}
            <p>
              <Link href="/client" className="btn secondary no-underline">
                Open the Organisation portal
              </Link>
            </p>
          </section>
        ) : null}

        {isStudent ? (
          <section className="card grid gap-3" aria-labelledby="student-heading">
            <h2 id="student-heading" className="text-xl font-semibold text-navy">
              Student
            </h2>
            {courses.length === 0 ? (
              <p>You are not enrolled on any courses yet.</p>
            ) : (
              <TableWrap label="Your courses">
                <table className="compact">
                  <thead>
                    <tr>
                      <th>Course</th>
                      <th>Through</th>
                      <th>Completion</th>
                      <th>Access</th>
                      <th>Access ends</th>
                    </tr>
                  </thead>
                  <tbody>
                    {courses.map((course) => (
                      <tr key={course.enrolmentId}>
                        <td className="font-medium text-navy">{course.courseTitle}</td>
                        <td>{course.source === "org_seat" ? course.organisationName || "Organisation seat" : "Bought yourself"}</td>
                        <td>
                          <Completion course={course} />
                        </td>
                        <td>
                          <StatusBadge status={course.lmsAccess === "open" ? "open" : (course.revokeReason ?? "revoked")} prefix="Access" />
                        </td>
                        <td className="whitespace-nowrap">{seatDate(course.accessEndsAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
            <p>
              <Link href="/student" className="btn secondary no-underline">
                Open the Student portal
              </Link>
            </p>
          </section>
        ) : null}
      </main>
      <PublicFooter />
    </>
  );
}
