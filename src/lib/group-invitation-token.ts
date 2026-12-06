import { createHmac } from "node:crypto";

export function hashGroupInvitationToken(rawToken: string, secret: string): string {
  return createHmac("sha256", secret).update(rawToken).digest("hex");
}
