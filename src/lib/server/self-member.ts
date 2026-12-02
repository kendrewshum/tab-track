import { and, eq, isNull } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

import { members, users } from "@/db/schema";
import { planSelfMember, toMemberName } from "@/lib/member-identity";

/** A database or an open transaction. */
export type SelfMemberExecutor = Pick<
  LibSQLDatabase<Record<string, unknown>>,
  "select" | "insert" | "update"
>;

export type EnsureSelfMemberResult = {
  memberId: string;
  name: string;
  outcome: "existing" | "linked" | "created";
};

async function findLinkedMember(
  executor: SelfMemberExecutor,
  groupId: string,
  userId: string,
): Promise<{ id: string; name: string } | null> {
  const [member] = await executor
    .select({ id: members.id, name: members.name })
    .from(members)
    .where(and(eq(members.groupId, groupId), eq(members.userId, userId)))
    .limit(1);
  return member ?? null;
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
): Promise<{ id: string; name: string } | null> {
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

async function createLinkedMember(
  executor: SelfMemberExecutor,
  input: { id: string; groupId: string; userId: string; name: string },
): Promise<void> {
  await executor.insert(members).values(input);
}

/**
 * Makes sure the account has a ledger member in the group. Keeps an existing
 * link, otherwise links the one unclaimed member named like the account, and
 * otherwise creates a member named after the account. Run it inside the
 * caller's transaction.
 */
export async function ensureSelfMember(
  executor: SelfMemberExecutor,
  input: { groupId: string; userId: string; generateId: () => string },
): Promise<EnsureSelfMemberResult> {
  const existing = await findLinkedMember(executor, input.groupId, input.userId);
  if (existing) {
    return { memberId: existing.id, name: existing.name, outcome: "existing" };
  }

  const displayName = await findDisplayName(executor, input.userId);
  const unclaimedMembers = await executor
    .select({ id: members.id, name: members.name })
    .from(members)
    .where(and(eq(members.groupId, input.groupId), isNull(members.userId)));

  const plan = planSelfMember({ displayName, unclaimedMembers });
  if (plan.kind === "link") {
    const linked = await linkUnclaimedMember(
      executor,
      input.groupId,
      plan.memberId,
      input.userId,
    );
    if (linked) {
      return { memberId: linked.id, name: linked.name, outcome: "linked" };
    }
  }

  const name = plan.kind === "create" ? plan.name : toMemberName(displayName);
  const memberId = input.generateId();
  await createLinkedMember(executor, {
    id: memberId,
    groupId: input.groupId,
    userId: input.userId,
    name,
  });
  return { memberId, name, outcome: "created" };
}

export type ClaimSelfMemberResult =
  | { kind: "already-linked"; memberId: string }
  | { kind: "linked"; memberId: string }
  | { kind: "created"; memberId: string }
  | { kind: "unavailable" };

/**
 * Lets an account with access but no member say which member it is, or add
 * itself under its display name. Only unclaimed members of the same group can
 * be chosen.
 */
export async function claimSelfMember<TSchema extends Record<string, unknown>>(
  db: LibSQLDatabase<TSchema>,
  input: {
    groupId: string;
    userId: string;
    memberId: string | null;
    generateId: () => string;
  },
): Promise<ClaimSelfMemberResult> {
  return db.transaction(async (tx) => {
    const existing = await findLinkedMember(tx, input.groupId, input.userId);
    if (existing) {
      return { kind: "already-linked", memberId: existing.id };
    }

    if (input.memberId !== null) {
      const linked = await linkUnclaimedMember(
        tx,
        input.groupId,
        input.memberId,
        input.userId,
      );
      return linked
        ? { kind: "linked", memberId: linked.id }
        : { kind: "unavailable" };
    }

    const memberId = input.generateId();
    await createLinkedMember(tx, {
      id: memberId,
      groupId: input.groupId,
      userId: input.userId,
      name: toMemberName(await findDisplayName(tx, input.userId)),
    });
    return { kind: "created", memberId };
  });
}
