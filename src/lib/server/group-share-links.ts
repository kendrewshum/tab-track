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
} from "@/lib/server/group-invitation-claims";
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

/**
 * Turns the group's share link on, or replaces it so the previous link stops
 * working. Returns the new link id.
 */
export async function resetGroupShareLink<TSchema extends Record<string, unknown>>(
  db: Database<TSchema>,
  input: {
    groupId: string;
    userId: string;
    now: number;
    generateLinkId?: () => string;
  },
): Promise<string> {
  const id = (input.generateLinkId ?? generateGroupShareLinkId)();
  await db.transaction(async (tx) => {
    await tx.delete(groupShareLinks).where(eq(groupShareLinks.groupId, input.groupId));
    await tx.insert(groupShareLinks).values({
      id,
      groupId: input.groupId,
      createdByUserId: input.userId,
      createdAt: input.now,
    });
  });
  return id;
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
