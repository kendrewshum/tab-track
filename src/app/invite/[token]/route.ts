import { db } from "@/db";
import {
  GROUP_INVITATION_COOKIE_TTL_SECONDS,
  privateRedirect,
  redirectToInvitationClaim,
} from "@/lib/server/group-invitation-cookie";
import {
  createGroupInvitationClaimStore,
  inspectGroupInvitation,
} from "@/lib/server/group-invitation-claims";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const UNAVAILABLE_PATH = "/invite/result?status=unavailable";

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  const secret = process.env.AUTH_SECRET;
  if (!secret?.trim()) {
    return privateRedirect(request, UNAVAILABLE_PATH);
  }

  try {
    const { token } = await context.params;
    const now = Date.now();
    const inspection = await inspectGroupInvitation(
      createGroupInvitationClaimStore(db),
      { rawToken: token, secret, now },
    );
    if (inspection.kind !== "active") {
      return privateRedirect(request, UNAVAILABLE_PATH);
    }

    const remainingSeconds = Math.floor(
      (inspection.expiresAt - now) / 1_000,
    );
    if (remainingSeconds < 1) {
      return privateRedirect(request, UNAVAILABLE_PATH);
    }

    return redirectToInvitationClaim(
      request,
      token,
      Math.min(GROUP_INVITATION_COOKIE_TTL_SECONDS, remainingSeconds),
    );
  } catch {
    return privateRedirect(request, UNAVAILABLE_PATH);
  }
}
