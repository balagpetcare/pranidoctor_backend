/**
 * Which organisation a portal request acts for. Pure, so it can be tested without a database.
 *  - only active memberships of ACTIVE organisations count (a suspended organisation has no live membership);
 *  - no preference → the first live membership;
 *  - a preference (x-portal-org) for an organisation the user is not a live member of is refused, never ignored:
 *    the caller must not silently end up acting for a different organisation than the one it asked for.
 */
export type MembershipLike = { organizationId: string; isActive: boolean; organization: { status: string } };

export function pickLiveMembership<T extends MembershipLike>(memberships: readonly T[], preferredOrgId?: string | null): T | null {
  const live = memberships.filter((m) => m.isActive && m.organization.status === 'ACTIVE');
  const preferred = preferredOrgId?.trim();
  if (preferred) return live.find((m) => m.organizationId === preferred) ?? null;
  return live[0] ?? null;
}
