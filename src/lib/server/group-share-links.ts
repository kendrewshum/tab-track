import { eq } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

import { groupAccess, groupShareLinks } from "@/db/schema";
import {
  generateGroupShareLinkId,
  verifyGroupShareLinkToken,
} from "@/lib/group-share-link-token";
import {
  isMemberLinkUniqueConflict,
  retryWhenDatabaseBusy,
} from "@/lib/server/sqlite-errors";
import { ensureSelfMemberOrAsk } from "@/lib/server/self-member";

type Database<TSchema extends Record<string, unknown>> = LibSQLDatabase<TSchema>;

export type GroupShareLinkJoinResult =
  | { kind: "joined"; groupId: string }
  | { kind: "unavailable" };

/** The group's current share link id, or null when the link is off. */
export async function findGroupShareLinkId<TSchema extends Record<string, unknown>>(
  db: Database<TSchema>,
  groupId: string,
): Promise<string | null> {
  const [link] = await db
    .select({ id: groupShareLinks.id })
    .from(groupShareLinks)
    .where(eq(groupShareLinks.groupId, groupId))
    .limit(1);
  return link?.id ?? null;
}

type NewLinkInput = {
  groupId: string;
  userId: string;
  now: number;
  generateLinkId?: () => string;
};

function newLinkRow(input: NewLinkInput) {
  return {
    id: (input.generateLinkId ?? generateGroupShareLinkId)(),
    groupId: input.groupId,
    createdByUserId: input.userId,
    createdAt: input.now,
  };
}

/**
 * Turns the group's share link on. A link that is already on is kept, so a
 * stale page cannot break a link the owner has already shared.
 */
export async function createGroupShareLink<TSchema extends Record<string, unknown>>(
  db: Database<TSchema>,
  input: NewLinkInput,
): Promise<void> {
  await db
    .insert(groupShareLinks)
    .values(newLinkRow(input))
    .onConflictDoNothing({ target: groupShareLinks.groupId });
}

/** Replaces the group's share link so the previous one stops working. */
export async function resetGroupShareLink<TSchema extends Record<string, unknown>>(
  db: Database<TSchema>,
  input: NewLinkInput,
): Promise<void> {
  const { groupId, ...replacement } = newLinkRow(input);
  await db
    .insert(groupShareLinks)
    .values({ groupId, ...replacement })
    .onConflictDoUpdate({ target: groupShareLinks.groupId, set: replacement });
}

export async function turnOffGroupShareLink<TSchema extends Record<string, unknown>>(
  db: Database<TSchema>,
  groupId: string,
): Promise<void> {
  await db.delete(groupShareLinks).where(eq(groupShareLinks.groupId, groupId));
}

async function findGroupIdForLink(
  db: Pick<Database<Record<string, unknown>>, "select">,
  linkId: string,
): Promise<string | null> {
  const [link] = await db
    .select({ groupId: groupShareLinks.groupId })
    .from(groupShareLinks)
    .where(eq(groupShareLinks.id, linkId))
    .limit(1);
  return link?.groupId ?? null;
}

/** Whether the token is a valid, current share link for some group. */
export async function isGroupShareLinkActive<TSchema extends Record<string, unknown>>(
  db: Database<TSchema>,
  input: { rawToken: string; secret: string },
): Promise<boolean> {
  const linkId = verifyGroupShareLinkToken(input.rawToken, input.secret);
  return linkId !== null && (await findGroupIdForLink(db, linkId)) !== null;
}

/**
 * Gives the account member access to the link's group. Its name there is
 * matched or created automatically when that is unambiguous; otherwise the
 * group page asks "Which one is you?". Joining a group the account can
 * already open changes nothing.
 */
export async function joinGroupWithShareLink<TSchema extends Record<string, unknown>>(
  db: Database<TSchema>,
  input: {
    rawToken: string;
    secret: string;
    userId: string;
    now: number;
    generateId: () => string;
  },
): Promise<GroupShareLinkJoinResult> {
  const linkId = verifyGroupShareLinkToken(input.rawToken, input.secret);
  if (linkId === null) {
    return { kind: "unavailable" };
  }

  return retryWhenDatabaseBusy(() =>
    db.transaction(async (tx): Promise<GroupShareLinkJoinResult> => {
      const groupId = await findGroupIdForLink(tx, linkId);
      if (groupId === null) {
        return { kind: "unavailable" };
      }

      await tx
        .insert(groupAccess)
        .values({
          id: input.generateId(),
          groupId,
          userId: input.userId,
          role: "member",
        })
        .onConflictDoNothing({ target: [groupAccess.groupId, groupAccess.userId] });

      try {
        await ensureSelfMemberOrAsk(tx, {
          groupId,
          userId: input.userId,
          now: input.now,
          generateId: input.generateId,
        });
      } catch (error) {
        if (!isMemberLinkUniqueConflict(error)) {
          throw error;
        }
      }

      return { kind: "joined", groupId };
    }),
  );
}
