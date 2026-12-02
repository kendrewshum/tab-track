export type UnclaimedMember = { id: string; name: string };

export type SelfMemberPlan =
  | { kind: "link"; memberId: string }
  | { kind: "create"; name: string };

export const FALLBACK_MEMBER_NAME = "New member";

/** Form value for "I'm not listed — add me" on the self-claim card. */
export const NEW_SELF_MEMBER_VALUE = "__new__";

export function normalizeMemberName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function toMemberName(displayName: string | null | undefined): string {
  const name = (displayName ?? "").trim().replace(/\s+/g, " ");
  return name || FALLBACK_MEMBER_NAME;
}

/**
 * Returns the unclaimed member whose name matches the display name, but only
 * when exactly one does. Ambiguous names never match.
 */
export function findUniqueNameMatch(
  displayName: string | null | undefined,
  unclaimedMembers: UnclaimedMember[],
): UnclaimedMember | null {
  const target = normalizeMemberName(displayName ?? "");
  if (!target) {
    return null;
  }

  const matches = unclaimedMembers.filter(
    (member) => normalizeMemberName(member.name) === target,
  );
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Decides which ledger member an account becomes when it joins a group and is
 * not yet linked: a uniquely matching unclaimed member, or a new one.
 */
export function planSelfMember(input: {
  displayName: string | null | undefined;
  unclaimedMembers: UnclaimedMember[];
}): SelfMemberPlan {
  const match = findUniqueNameMatch(input.displayName, input.unclaimedMembers);
  if (match) {
    return { kind: "link", memberId: match.id };
  }

  return { kind: "create", name: toMemberName(input.displayName) };
}
