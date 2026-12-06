import type { LibSQLDatabase } from "drizzle-orm/libsql";

import { isGroupShareLinkToken } from "@/lib/group-share-link-token";
import {
  claimGroupInvitation,
  createGroupInvitationClaimStore,
  isInvitationAuthorizedForSignup,
} from "@/lib/server/group-invitation-claims";
import {
  isGroupShareLinkActive,
  joinGroupWithShareLink,
} from "@/lib/server/group-share-links";

// The invitation cookie holds either an email invitation token or a group
// share link token. These pick the right flow for the token.

type Database<TSchema extends Record<string, unknown>> = LibSQLDatabase<TSchema>;

export type PendingJoinResult =
  | { kind: "joined"; groupId: string }
  | { kind: "account-mismatch" }
  | { kind: "unavailable" };

/**
 * Whether the token lets this email sign up without the app invite code. A
 * group share link lets anyone holding it sign up; an email invitation only
 * lets the invited address sign up.
 */
export function isSignupAuthorizedForPendingJoin<TSchema extends Record<string, unknown>>(
  db: Database<TSchema>,
  input: { rawToken: string; secret: string; email: string; now: number },
): Promise<boolean> {
  return isGroupShareLinkToken(input.rawToken)
    ? isGroupShareLinkActive(db, { rawToken: input.rawToken, secret: input.secret })
    : isInvitationAuthorizedForSignup(createGroupInvitationClaimStore(db), input);
}

/** Gives the signed-in account access to the group the token points to. */
export async function completePendingJoin<TSchema extends Record<string, unknown>>(
  db: Database<TSchema>,
  input: {
    rawToken: string;
    secret: string;
    user: { id: string; email: string };
    now: number;
    generateId: () => string;
  },
): Promise<PendingJoinResult> {
  const { rawToken, secret, user, now, generateId } = input;
  if (isGroupShareLinkToken(rawToken)) {
    return joinGroupWithShareLink(db, { rawToken, secret, userId: user.id, now, generateId });
  }

  const result = await claimGroupInvitation(createGroupInvitationClaimStore(db), {
    rawToken,
    secret,
    user,
    now,
  });
  return result.kind === "claimed" ? { kind: "joined", groupId: result.groupId } : result;
}
