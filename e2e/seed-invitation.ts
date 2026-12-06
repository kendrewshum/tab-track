import { randomBytes, randomUUID } from "node:crypto";

import { createClient } from "@libsql/client";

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
  try {
    let memberId: string | null = null;
    if (input.memberName) {
      const result = await client.execute({
        sql: "SELECT id FROM members WHERE group_id = ? AND name = ? AND user_id IS NULL",
        args: [input.groupId, input.memberName],
      });
      if (result.rows.length !== 1) {
        throw new Error(`Expected one unclaimed member named ${input.memberName}`);
      }
      memberId = String(result.rows[0].id);
    }

    const rawToken = randomBytes(32).toString("base64url");
    const now = Date.now();
    await client.execute({
      sql: `INSERT INTO group_invitations
              (id, group_id, email, role, member_id, token_hash, expires_at, created_at, updated_at)
            VALUES (?, ?, ?, 'member', ?, ?, ?, ?, ?)`,
      args: [
        randomUUID(),
        input.groupId,
        input.email.trim().toLowerCase(),
        memberId,
        hashGroupInvitationToken(rawToken, E2E_AUTH_SECRET),
        now + INVITATION_TTL_MS,
        now,
        now,
      ],
    });
    return `/invite/${rawToken}`;
  } finally {
    client.close();
  }
}
