import { and, eq, isNull } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

import { members, users } from "@/db/schema";
import { findUniqueNameMatch, toMemberName } from "@/lib/member-identity";

/** A database or an open transaction. */
export type SelfMemberExecutor = Pick<
  LibSQLDatabase<Record<string, unknown>>,
  "select" | "insert" | "update"
>;

type MemberRef = { id: string; name: string };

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

async function createSelfMember(
  executor: SelfMemberExecutor,
  input: { groupId: string; userId: string; generateId: () => string },
): Promise<MemberRef> {
  const member = {
    id: input.generateId(),
    groupId: input.groupId,
    userId: input.userId,
    name: toMemberName(await findDisplayName(executor, input.userId)),
  };
  await executor.insert(members).values(member);
  return { id: member.id, name: member.name };
}

/**
 * Makes sure the account has a ledger member in the group, in this order:
 * keep its existing link; else link the preferred member if still unclaimed;
 * else link the one unclaimed member named like the account; else create a
 * member named after the account. Run it inside the caller's transaction.
 */
export async function ensureSelfMember(
  executor: SelfMemberExecutor,
  input: {
    groupId: string;
    userId: string;
    preferredMemberId?: string | null;
    generateId: () => string;
  },
): Promise<MemberRef> {
  const groupMembers = await executor
    .select({ id: members.id, name: members.name, userId: members.userId })
    .from(members)
    .where(eq(members.groupId, input.groupId));

  const existing = groupMembers.find((member) => member.userId === input.userId);
  if (existing) {
    return { id: existing.id, name: existing.name };
  }

  const unclaimed = groupMembers.filter((member) => member.userId === null);
  const candidate =
    unclaimed.find((member) => member.id === input.preferredMemberId) ??
    findUniqueNameMatch(await findDisplayName(executor, input.userId), unclaimed);
  if (candidate) {
    const linked = await linkUnclaimedMember(
      executor,
      input.groupId,
      candidate.id,
      input.userId,
    );
    if (linked) {
      return linked;
    }
  }

  return createSelfMember(executor, input);
}

/**
 * Lets an account with access but no member say which member it is
 * (`memberId`), or add itself under its display name (`null`). Only unclaimed
 * members of the same group can be chosen. Returns false when the chosen
 * member is not available; an account that is already linked is left as is.
 */
export async function claimSelfMember<TSchema extends Record<string, unknown>>(
  db: LibSQLDatabase<TSchema>,
  input: {
    groupId: string;
    userId: string;
    memberId: string | null;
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
      await createSelfMember(tx, input);
      return true;
    }

    return (
      (await linkUnclaimedMember(tx, input.groupId, input.memberId, input.userId)) !== null
    );
  });
}
