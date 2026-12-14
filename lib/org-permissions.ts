/** What an organisation admin may do. Pure, so it can be unit-tested. */
export const ORG_PERMISSIONS = ["buy_seats", "invite_learners", "view_reports", "org_settings"] as const;

export type OrgPermission = (typeof ORG_PERMISSIONS)[number];

export const orgPermissionInfo: Record<OrgPermission, { label: string; hint: string }> = {
  buy_seats: { label: "Buy seats", hint: "Buy seats and pay for extensions." },
  invite_learners: { label: "Invite learners", hint: "Invite, resend and cancel seat invitations." },
  view_reports: { label: "See reports", hint: "View and download learner progress reports." },
  org_settings: {
    label: "Organisation settings",
    hint: "Change the organisation's details and billing, and manage its admins and their permissions.",
  },
};

/** The permissions a newly added organisation admin starts with. */
export const DEFAULT_NEW_ADMIN_PERMISSIONS: OrgPermission[] = ["buy_seats", "invite_learners", "view_reports"];

/** Keeps only known permissions, in a fixed order, without repeats. */
export function cleanPermissions(values: readonly unknown[]): OrgPermission[] {
  return ORG_PERMISSIONS.filter((permission) => values.includes(permission));
}

/**
 * Checks a change against the rule that every permission is always held by at least one of
 * the organisation's admins: a lone admin keeps all of them, and several admins can split
 * them as they like. `permissions: null` means the person leaves. Returns the problem in
 * words, or null if the change is fine.
 */
export function coverageProblem(
  members: { userId: string; permissions: readonly string[] }[],
  change: { userId: string; permissions: readonly string[] | null },
): string | null {
  const after = members
    .map((member) => (member.userId === change.userId ? { ...member, permissions: change.permissions } : member))
    .filter((member): member is { userId: string; permissions: readonly string[] } => member.permissions !== null);
  if (after.length === 0) return null;
  const missing = ORG_PERMISSIONS.filter((permission) => !after.some((member) => member.permissions.includes(permission)));
  if (missing.length === 0) return null;
  const names = missing.map((permission) => `“${orgPermissionInfo[permission].label}”`).join(", ");
  return after.length === 1
    ? `Your organisation's only admin must keep every permission. Missing: ${names}.`
    : `At least one admin must keep each permission. Nobody would have ${names}. Give it to another admin first.`;
}

/** The permissions only this admin holds, which someone else must take over before they leave. */
export function permissionsOnlyHeldBy(members: { userId: string; permissions: readonly OrgPermission[] }[], userId: string): OrgPermission[] {
  const me = members.find((member) => member.userId === userId);
  if (!me) return [];
  const others = members.filter((member) => member.userId !== userId);
  return me.permissions.filter((permission) => !others.some((other) => other.permissions.includes(permission)));
}
