import { randomBytes, randomUUID } from "node:crypto";

import { createClient } from "@libsql/client";
import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";

import { groupInvitations, members } from "../src/db/schema";
import { hashGroupInvitationToken } from "../src/lib/group-invitation-token";
import { E2E_AUTH_SECRET, E2E_DATABASE_PATH } from "./test-env";

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Owners can no longer send email invitations, but ones sent before that
 * keep working until they expire. Tests write them straight to the test
 * database to keep covering that path. Returns the invitation's path.
 */
export async function seedEmailInvitation(input: {
  groupId: string;
  email: string;
  memberName?: string;
}): Promise<string> {
  const client = createClient({ url: `file:${E2E_DATABASE_PATH}` });
  const db = drizzle(client);
  try {
    let memberId: string | null = null;
    if (input.memberName) {
      const matches = await db
        .select({ id: members.id })
        .from(members)
        .where(
          and(
            eq(members.groupId, input.groupId),
            eq(members.name, input.memberName),
            isNull(members.userId),
          ),
        );
      if (matches.length !== 1) {
        throw new Error(`Expected one unclaimed member named ${input.memberName}`);
      }
      memberId = matches[0].id;
    }

    const rawToken = randomBytes(32).toString("base64url");
    const now = Date.now();
    await db.insert(groupInvitations).values({
      id: randomUUID(),
      groupId: input.groupId,
      email: input.email.trim().toLowerCase(),
      memberId,
      tokenHash: hashGroupInvitationToken(rawToken, E2E_AUTH_SECRET),
      expiresAt: now + INVITATION_TTL_MS,
      createdAt: now,
      updatedAt: now,
    });
    return `/invite/${rawToken}`;
  } finally {
    client.close();
  }
}
