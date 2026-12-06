import { and, eq, gt, isNull } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

import { groupAccess, groupInvitations } from "@/db/schema";
import { hashGroupInvitationToken } from "@/lib/group-invitation-token";
import { ensureSelfMember } from "@/lib/server/self-member";
import {
  isMemberLinkUniqueConflict,
  retryWhenDatabaseBusy,
} from "@/lib/server/sqlite-errors";
import { generateId } from "@/lib/utils";


export type InvitationInspection =
  | { kind: "active"; expiresAt: number }
  | { kind: "unavailable" };

export type InvitationClaimResult =
  | { kind: "claimed"; groupId: string }
  | { kind: "account-mismatch" }
  | { kind: "unavailable" };

type ActiveInvitation = {
  id: string;
  groupId: string;
  email: string;
  memberId: string | null;
  expiresAt: number;
};

export type GroupInvitationClaimTransaction = {
  findActiveInvitation(
    tokenHash: string,
    now: number,
  ): Promise<ActiveInvitation | null>;
  markClaimed(input: {
    invitationId: string;
    tokenHash: string;
    userId: string;
    now: number;
  }): Promise<boolean>;
  grantAccess(groupId: string, userId: string): Promise<void>;
  /** Keeps, links (preferring the invited member) or creates the account's member. */
  ensureSelfMember(
    groupId: string,
    userId: string,
    preferredMemberId: string | null,
    now: number,
  ): Promise<void>;
};

export type GroupInvitationClaimStore = {
  findActiveInvitation(
    tokenHash: string,
    now: number,
  ): Promise<ActiveInvitation | null>;
  transaction<T>(
    callback: (tx: GroupInvitationClaimTransaction) => Promise<T>,
  ): Promise<T>;
  isMemberLinkUniqueConflict(error: unknown): boolean;
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function inspectGroupInvitation(
  store: GroupInvitationClaimStore,
  input: { rawToken: string; secret: string; now: number },
): Promise<InvitationInspection> {
  const invitation = await store.findActiveInvitation(
    hashGroupInvitationToken(input.rawToken, input.secret),
    input.now,
  );
  return invitation === null
    ? { kind: "unavailable" }
    : { kind: "active", expiresAt: invitation.expiresAt };
}

export async function isInvitationAuthorizedForSignup(
  store: GroupInvitationClaimStore,
  input: {
    rawToken: string;
    secret: string;
    email: string;
    now: number;
  },
): Promise<boolean> {
  const invitation = await store.findActiveInvitation(
    hashGroupInvitationToken(input.rawToken, input.secret),
    input.now,
  );
  return (
    invitation !== null &&
    normalizeEmail(invitation.email) === normalizeEmail(input.email)
  );
}

export async function claimGroupInvitation(
  store: GroupInvitationClaimStore,
  input: {
    rawToken: string;
    secret: string;
    user: { id: string; email: string };
    now: number;
  },
): Promise<InvitationClaimResult> {
  const tokenHash = hashGroupInvitationToken(input.rawToken, input.secret);
  const preflightInvitation = await store.findActiveInvitation(
    tokenHash,
    input.now,
  );
  if (preflightInvitation === null) {
    return { kind: "unavailable" };
  }
  if (
    normalizeEmail(preflightInvitation.email) !==
    normalizeEmail(input.user.email)
  ) {
    return { kind: "account-mismatch" };
  }

  const runClaimTransaction = () =>
    store.transaction(async (tx): Promise<InvitationClaimResult> => {
      const invitation = await tx.findActiveInvitation(tokenHash, input.now);
      if (invitation === null) {
        return { kind: "unavailable" };
      }
      if (
        normalizeEmail(invitation.email) !== normalizeEmail(input.user.email)
      ) {
        return { kind: "account-mismatch" };
      }

      const claimed = await tx.markClaimed({
        invitationId: invitation.id,
        tokenHash,
        userId: input.user.id,
        now: input.now,
      });
      if (!claimed) {
        return { kind: "unavailable" };
      }

      await tx.grantAccess(invitation.groupId, input.user.id);

      try {
        await tx.ensureSelfMember(
          invitation.groupId,
          input.user.id,
          invitation.memberId,
          input.now,
        );
      } catch (error) {
        if (!store.isMemberLinkUniqueConflict(error)) {
          throw error;
        }
      }

      return { kind: "claimed", groupId: invitation.groupId };
    });

  return retryWhenDatabaseBusy(runClaimTransaction);
}

async function selectActiveInvitation(
  db: Pick<LibSQLDatabase<Record<string, unknown>>, "select">,
  tokenHash: string,
  now: number,
): Promise<ActiveInvitation | null> {
  const [invitation] = await db
    .select({
      id: groupInvitations.id,
      groupId: groupInvitations.groupId,
      email: groupInvitations.email,
      memberId: groupInvitations.memberId,
      expiresAt: groupInvitations.expiresAt,
    })
    .from(groupInvitations)
    .where(
      and(
        eq(groupInvitations.tokenHash, tokenHash),
        isNull(groupInvitations.claimedAt),
        isNull(groupInvitations.cancelledAt),
        gt(groupInvitations.expiresAt, now),
      ),
    )
    .limit(1);
  return invitation ?? null;
}

export function createGroupInvitationClaimStore<
  TSchema extends Record<string, unknown>,
>(db: LibSQLDatabase<TSchema>): GroupInvitationClaimStore {
  return {
    findActiveInvitation: (tokenHash, now) =>
      selectActiveInvitation(db, tokenHash, now),
    transaction: (callback) =>
      db.transaction(async (tx) =>
        callback({
          findActiveInvitation: (tokenHash, now) =>
            selectActiveInvitation(tx, tokenHash, now),

          async markClaimed(input) {
            const claimed = await tx
              .update(groupInvitations)
              .set({
                claimedAt: input.now,
                claimedByUserId: input.userId,
                updatedAt: input.now,
              })
              .where(
                and(
                  eq(groupInvitations.id, input.invitationId),
                  eq(groupInvitations.tokenHash, input.tokenHash),
                  isNull(groupInvitations.claimedAt),
                  isNull(groupInvitations.cancelledAt),
                  gt(groupInvitations.expiresAt, input.now),
                ),
              )
              .returning({ id: groupInvitations.id });
            return claimed.length === 1;
          },

          async grantAccess(groupId, userId) {
            await tx
              .insert(groupAccess)
              .values({
                id: generateId(),
                groupId,
                userId,
                role: "member",
              })
              .onConflictDoNothing({
                target: [groupAccess.groupId, groupAccess.userId],
              });
          },

          async ensureSelfMember(groupId, userId, preferredMemberId, now) {
            await ensureSelfMember(tx, {
              groupId,
              userId,
              preferredMemberId,
              now,
              generateId,
            });
          },
        }),
      ),
    isMemberLinkUniqueConflict,
  };
}
