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
 * Checks a permission change against the rule that an organisation always keeps at least
 * one admin with Organisation settings. Returns the problem in words, or null if it is fine.
 */
export function settingsHolderProblem(
  members: { userId: string; permissions: readonly string[] }[],
  change: { userId: string; permissions: readonly string[] | null },
): string | null {
  const after = members
    .map((member) => (member.userId === change.userId ? { ...member, permissions: change.permissions } : member))
    .filter((member): member is { userId: string; permissions: readonly string[] } => member.permissions !== null);
  if (after.some((member) => member.permissions.includes("org_settings"))) return null;
  return "At least one organisation admin must keep Organisation settings.";
}

/**
 * The permissions only this admin holds, which they must pass on before leaving. Only counted
 * when they have Organisation settings: without it they couldn't give them away, and whoever
 * has it can turn them on for someone else later.
 */
export function permissionsOnlyHeldBy(members: { userId: string; permissions: readonly OrgPermission[] }[], userId: string): OrgPermission[] {
  const me = members.find((member) => member.userId === userId);
  if (!me?.permissions.includes("org_settings")) return [];
  const others = members.filter((member) => member.userId !== userId);
  return me.permissions.filter((permission) => !others.some((other) => other.permissions.includes(permission)));
}
