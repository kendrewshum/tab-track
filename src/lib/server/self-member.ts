import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

import { groupInvitations, members, users } from "@/db/schema";
import { findUniqueNameMatch, toMemberName } from "@/lib/member-identity";

/** A database or an open transaction. */
export type SelfMemberExecutor = Pick<
  LibSQLDatabase<Record<string, unknown>>,
  "select" | "insert" | "update"
>;

type MemberRef = { id: string; name: string };

/**
 * Members that a still-active invitation has promised to its recipient. Nobody
 * else may claim them, by name match or from the "Which one is you?" card.
 */
export async function listReservedMemberIds(
  executor: Pick<SelfMemberExecutor, "select">,
  groupId: string,
  now: number,
): Promise<Set<string>> {
  const rows = await executor
    .select({ memberId: groupInvitations.memberId })
    .from(groupInvitations)
    .where(
      and(
        eq(groupInvitations.groupId, groupId),
        isNotNull(groupInvitations.memberId),
        isNull(groupInvitations.claimedAt),
        isNull(groupInvitations.cancelledAt),
        gt(groupInvitations.expiresAt, now),
      ),
    );
  return new Set(rows.flatMap((row) => (row.memberId ? [row.memberId] : [])));
}

async function findDisplayName(
  executor: SelfMemberExecutor,
  userId: string,
): Promise<string | null> {
  const [user] = await executor
    .select({ displayName: users.displayName })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return user?.displayName ?? null;
}

async function linkUnclaimedMember(
  executor: SelfMemberExecutor,
  groupId: string,
  memberId: string,
  userId: string,
): Promise<MemberRef | null> {
  const [linked] = await executor
    .update(members)
    .set({ userId })
    .where(
      and(
        eq(members.groupId, groupId),
        eq(members.id, memberId),
        isNull(members.userId),
      ),
    )
    .returning({ id: members.id, name: members.name });
  return linked ?? null;
}

async function insertSelfMember(
  executor: SelfMemberExecutor,
  input: { groupId: string; userId: string; generateId: () => string },
  displayName: string | null,
): Promise<MemberRef> {
  const member = {
    id: input.generateId(),
    groupId: input.groupId,
    userId: input.userId,
    name: toMemberName(displayName),
  };
  await executor.insert(members).values(member);
  return { id: member.id, name: member.name };
}

type SelfMemberInput = {
  groupId: string;
  userId: string;
  preferredMemberId?: string | null;
  now: number;
  generateId: () => string;
};

/**
 * The account's member when it has one or one can be linked unambiguously;
 * otherwise null, with the members it could choose from and its display name.
 */
async function findOrLinkSelfMember(
  executor: SelfMemberExecutor,
  input: SelfMemberInput,
): Promise<{ member: MemberRef | null; choices: MemberRef[]; displayName: string | null }> {
  const groupMembers = await executor
    .select({ id: members.id, name: members.name, userId: members.userId })
    .from(members)
    .where(eq(members.groupId, input.groupId));

  const existing = groupMembers.find((member) => member.userId === input.userId);
  if (existing) {
    return { member: { id: existing.id, name: existing.name }, choices: [], displayName: null };
  }

  const tryLink = async (memberId: string) => {
    const member = await linkUnclaimedMember(executor, input.groupId, memberId, input.userId);
    return member ? { member, choices: [], displayName: null } : null;
  };

  const unclaimed = groupMembers.filter((member) => member.userId === null);
  const preferred = unclaimed.find((member) => member.id === input.preferredMemberId);
  const linkedPreferred = preferred ? await tryLink(preferred.id) : null;
  if (linkedPreferred) {
    return linkedPreferred;
  }

  const choices = await listChoosableMembers(executor, input, unclaimed);
  const displayName = await findDisplayName(executor, input.userId);
  const match = findUniqueNameMatch(displayName, choices);
  const linkedMatch = match ? await tryLink(match.id) : null;
  return linkedMatch ?? { member: null, choices, displayName };
}

/**
 * Makes sure the account has a member in the group, in this order: keep its
 * existing link; else link the preferred member if still unclaimed; else link
 * the one unclaimed, unreserved member named like the account; else create a
 * member named after the account. Run it inside the caller's transaction,
 * after marking any invitation being accepted as claimed so its own member no
 * longer counts as reserved.
 */
export async function ensureSelfMember(
  executor: SelfMemberExecutor,
  input: SelfMemberInput,
): Promise<MemberRef> {
  const found = await findOrLinkSelfMember(executor, input);
  return found.member ?? insertSelfMember(executor, input, found.displayName);
}

/**
 * Like ensureSelfMember, but when no name matches and the group has unclaimed
 * names the account could be, it links nothing and returns null. The group
 * page then asks "Which one is you?" instead of adding a second entry for
 * someone the owner already added under another name.
 */
export async function ensureSelfMemberOrAsk(
  executor: SelfMemberExecutor,
  input: SelfMemberInput,
): Promise<MemberRef | null> {
  const found = await findOrLinkSelfMember(executor, input);
  if (found.member || found.choices.length > 0) {
    return found.member;
  }
  return insertSelfMember(executor, input, found.displayName);
}

/** Unclaimed members that no active invitation has promised to someone else. */
async function listChoosableMembers(
  executor: SelfMemberExecutor,
  input: { groupId: string; now: number },
  unclaimed: MemberRef[],
): Promise<MemberRef[]> {
  if (unclaimed.length === 0) {
    return [];
  }

  const reserved = await listReservedMemberIds(executor, input.groupId, input.now);
  return unclaimed.filter((member) => !reserved.has(member.id));
}

/**
 * Lets an account with access but no member say which member it is
 * (`memberId`), or add itself under its display name (`null`). Only unclaimed
 * members of the same group that no active invitation reserves can be chosen.
 * Returns false when the chosen member is not available; an account that is
 * already linked is left as is.
 */
export async function claimSelfMember<TSchema extends Record<string, unknown>>(
  db: LibSQLDatabase<TSchema>,
  input: {
    groupId: string;
    userId: string;
    memberId: string | null;
    now: number;
    generateId: () => string;
  },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.groupId, input.groupId), eq(members.userId, input.userId)))
      .limit(1);
    if (existing) {
      return true;
    }

    if (input.memberId === null) {
      await insertSelfMember(tx, input, await findDisplayName(tx, input.userId));
      return true;
    }

    const reserved = await listReservedMemberIds(tx, input.groupId, input.now);
    if (reserved.has(input.memberId)) {
      return false;
    }

    return (
      (await linkUnclaimedMember(tx, input.groupId, input.memberId, input.userId)) !== null
    );
  });
}
