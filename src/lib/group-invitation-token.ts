import { createHmac } from "node:crypto";

export const GROUP_INVITATION_COOKIE_TTL_SECONDS = 30 * 60;

export function hashGroupInvitationToken(rawToken: string, secret: string): string {
  return createHmac("sha256", secret).update(rawToken).digest("hex");
}
