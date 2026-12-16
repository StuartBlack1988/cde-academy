import Link from "next/link";
import { redirect } from "next/navigation";
import { ReferralGate } from "@/components/referral-gate";
import { PortalHeader, PublicFooter } from "@/components/chrome";
import { BookIcon, SettingsIcon, ShieldIcon, UserIcon, UsersIcon } from "@/components/icons";
import {
  AccountForm,
  DeleteAccount,
  MfaRolesForm,
  NotificationEmailForm,
  PlatformAdmins,
  PlatformSettingsForm,
  RefundFeeForm,
  RefundMaxProgressForm,
  RefundsSwitch,
  ReferralSourcesManager,
  OrganisationAdmins,
  OrganisationForm,
  PortalsManager,
  RegistrationForm,
} from "@/components/profile-forms";
import { Completion, seatDate } from "@/components/seats";
import { ContactEmail, StatusBadge, TableWrap } from "@/components/ui";
import { loadMfaRoles } from "@/lib/accounts";
import { viewer } from "@/lib/http";
import { adminCandidates, deletionCheck, loadPlatformSettings, loadProfile, platformAdmins } from "@/lib/profile";
import { referralSources } from "@/lib/referrals";
import { cartCount, refundAdminFeeCents, refundMaxProgressPercent, refundsEnabled } from "@/lib/commerce";

export const metadata = { title: "Your profile" };

export const dynamic = "force-dynamic";

type Section = "account" | "portals" | "admin" | "organisation" | "student";

type MenuItem = { id: Section; label: string; hint: string; icon: React.ReactNode };

type Profile = Awaited<ReturnType<typeof loadProfile>>;

/**
 * The signed-in person's profile, opened from their name in the header. A side menu
 * moves between the account, its portals and one section per role the person holds.
 */
export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ section?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  const query = await searchParams;
  const profile = await loadProfile(user);
  const isAdmin = user.roles.includes("admin");
  const isClient = user.roles.includes("client");
  const canManageOrg = user.orgPermissions.includes("org_settings");
  const isStudent = user.roles.includes("student");

  const icon = "h-5 w-5 shrink-0";
  const menu: MenuItem[] = [
    { id: "account", label: "Account", hint: "Name, email and password", icon: <UserIcon className={icon} /> },
    { id: "portals", label: "Portals", hint: "Your roles on this site", icon: <SettingsIcon className={icon} /> },
    ...(isAdmin ? [{ id: "admin" as const, label: "Admin", hint: "Admins, sign-in, settings and notifications", icon: <ShieldIcon className={icon} /> }] : []),
    ...(isClient ? [{ id: "organisation" as const, label: "Organisation", hint: "Details and admins", icon: <UsersIcon className={icon} /> }] : []),
    ...(isStudent ? [{ id: "student" as const, label: "Student", hint: "Registration and courses", icon: <BookIcon className={icon} /> }] : []),
  ];
  const current = menu.find((item) => item.id === query.section) ?? menu[0];
  const active = current.id;

  return (
    <>
      <PortalHeader title="Your profile" name={user.name} roles={user.roles} cartCount={await cartCount(user, undefined)} />
      <ReferralGate />
      <main id="main" className="mx-auto grid max-w-6xl gap-6 px-4 py-8 md:grid-cols-[15rem_1fr] md:items-start">
        <nav aria-label="Profile sections" className="md:sticky md:top-4">
          <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:grid md:gap-1 md:overflow-visible md:px-0 md:pb-0">
            {menu.map((item) => {
              const selected = item.id === active;
              return (
                <li key={item.id} className="shrink-0">
                  <Link
                    href={item.id === "account" ? "/profile" : `/profile?section=${item.id}`}
                    aria-current={selected ? "page" : undefined}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 no-underline transition-colors ${
                      selected ? "bg-navy text-white shadow-sm" : "text-navy hover:bg-mist"
                    }`}
                  >
                    {item.icon}
                    <span className="min-w-0">
                      <span className="block font-semibold">{item.label}</span>
                      <span className={`hidden text-xs md:block ${selected ? "text-white/80" : "text-ink/75"}`}>{item.hint}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="grid min-w-0 gap-5">
          <div>
            <h2 className="text-2xl font-semibold text-navy">{current.label}</h2>
            <p className="text-ink/75">{current.hint}</p>
          </div>

          {active === "account" ? (
            <>
              <Panel title="Personal details" description="How you appear on certificates, invoices and emails.">
                <AccountForm
                  name={user.name}
                  username={user.username}
                  email={user.email}
                  emailConfirmed={user.emailConfirmed}
                  pendingEmail={profile.pendingEmail}
                />
              </Panel>
              <Panel title="Password" description="We email you a secure link to choose a new password.">
                <p>
                  <Link href="/forgot-password" className="btn secondary no-underline">
                    Change your password
                  </Link>
                </p>
              </Panel>
              <Panel title="Your data" description="Everything CDE Academy holds about you, as a file you can keep.">
                <p>
                  <a href="/api/profile/export" className="btn secondary no-underline" download>
                    Download your data
                  </a>
                </p>
                <p className="text-sm text-ink/70">
                  See our <Link href="/privacy">Privacy notice</Link> for what we keep and why. To correct something you can&apos;t change here, email{" "}
                  <ContactEmail />.
                </p>
              </Panel>
              <Panel title="Delete account" description="Close your CDE Academy account for good.">
                <DeleteAccount {...(await deletionCheck(user))} />
              </Panel>
            </>
          ) : null}

          {active === "portals" ? (
            <Panel title="Your portals" description="Each portal is a role on this one account. Add one to use it with the same username and password.">
              <PortalsManager roles={user.roles} organisationName={profile.organisation?.name ?? ""} />
            </Panel>
          ) : null}

          {active === "admin" ? (
            <>
              <Panel title="Admins" description="Everyone who can use the Admin portal.">
                <PlatformAdmins admins={await platformAdmins()} candidates={await adminCandidates()} selfId={user.id} />
              </Panel>
              <Panel title="Authentication" description="Which portals need a code from an authenticator app as well as the password.">
                <MfaRolesForm roles={await loadMfaRoles()} />
              </Panel>
              <Panel title="System notifications" description="Where the site sends alerts that need an admin's attention.">
                <NotificationEmailForm email={profile.notificationEmail} />
              </Panel>
              <Panel title="Seats, payments and Xero" description="Site-wide settings for organisation seats, Payfast and invoicing.">
                <PlatformSettingsForm settings={await loadPlatformSettings()} />
              </Panel>
              <Panel title="Refunds" description="Whether students can ask for refunds, up to how far through a course, and the non-refundable part of every self-paid course refund.">
                <div className="grid gap-6">
                  <RefundsSwitch enabled={await refundsEnabled()} />
                  <RefundMaxProgressForm percent={await refundMaxProgressPercent()} />
                  <RefundFeeForm cents={await refundAdminFeeCents()} />
                </div>
              </Panel>
              <Panel
                title="“How did you hear about us?” answers"
                description="The choices offered when someone registers, and once after they first log in. Results are on the Admin portal's Sources tab."
              >
                <ReferralSourcesManager sources={(await referralSources()).map(({ id, label, asksDetail }) => ({ id, label, asksDetail }))} />
              </Panel>
              <PortalLink href="/admin" label="Open the Admin portal" />
            </>
          ) : null}

          {active === "organisation" ? (
            profile.organisation ? (
              <>
                <Panel title="Organisation details" description="Used on your invoices and in emails to your learners.">
                  <OrganisationForm
                    name={profile.organisation.name}
                    billingEmail={profile.organisation.billingEmail}
                    vatRegistered={profile.organisation.vatRegistered}
                    vatNumber={profile.organisation.vatNumber}
                    canEdit={canManageOrg}
                  />
                </Panel>
                <Panel title="Organisation admins" description="Who can manage your organisation, and what each of them can do.">
                  <OrganisationAdmins admins={profile.organisation.admins} selfId={user.id} canManage={canManageOrg} />
                </Panel>
                <PortalLink href="/client" label="Manage seats in the Organisation portal" />
              </>
            ) : (
              <Panel title="Organisation" description="Your account is not linked to an organisation yet.">
                <p>
                  Contact us at <ContactEmail /> and we&apos;ll link it for you.
                </p>
              </Panel>
            )
          ) : null}

          {active === "student" ? (
            <>
              <Panel title="Professional registration" description="Your registration numbers, for your CPD credits.">
                <RegistrationForm hpcsaNumber={profile.hpcsaNumber} nursingNumber={profile.nursingNumber} />
              </Panel>
              <Panel title="Your courses" description="Courses you are on now or have been on.">
                <StudentCourses courses={profile.courses} />
              </Panel>
              <PortalLink href="/student" label="Open the Student portal" />
            </>
          ) : null}
        </div>
      </main>
      <PublicFooter />
    </>
  );
}

function Panel({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="card grid gap-4 shadow-sm" aria-label={title}>
      <header className="border-b border-line pb-3">
        <h3 className="text-lg font-semibold text-navy">{title}</h3>
        {description ? <p className="text-sm text-ink/70">{description}</p> : null}
      </header>
      {children}
    </section>
  );
}

function PortalLink({ href, label }: { href: string; label: string }) {
  return (
    <p>
      <Link href={href} className="btn secondary no-underline">
        {label}
      </Link>
    </p>
  );
}

function StudentCourses({ courses }: { courses: Profile["courses"] }) {
  if (courses.length === 0) return <p>You are not enrolled on any courses yet.</p>;
  return (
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
  );
}
