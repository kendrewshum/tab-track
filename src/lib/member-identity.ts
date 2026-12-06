export type UnclaimedMember = { id: string; name: string };

export const FALLBACK_MEMBER_NAME = "New member";

/** Form value for "I'm not listed — add me" on the self-claim card. */
export const NEW_SELF_MEMBER_VALUE = "__new__";

function collapseWhitespace(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

export function normalizeMemberName(name: string): string {
  return collapseWhitespace(name).toLowerCase();
}

export function toMemberName(displayName: string | null | undefined): string {
  return collapseWhitespace(displayName ?? "") || FALLBACK_MEMBER_NAME;
}

/**
 * Returns the unclaimed member whose name matches the display name, but only
 * when exactly one does. Ambiguous names never match.
 */
export function findUniqueNameMatch<TMember extends UnclaimedMember>(
  displayName: string | null | undefined,
  unclaimedMembers: TMember[],
): TMember | null {
  const target = normalizeMemberName(displayName ?? "");
  if (!target) {
    return null;
  }

  const matches = unclaimedMembers.filter(
    (member) => normalizeMemberName(member.name) === target,
  );
  return matches.length === 1 ? matches[0] : null;
}
