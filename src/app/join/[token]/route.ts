import { db } from "@/db";
import {
  privateRedirect,
  redirectToInvitationClaim,
} from "@/lib/server/group-invitation-cookie";
import { isGroupShareLinkActive } from "@/lib/server/group-share-links";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const UNAVAILABLE_PATH = "/invite/result?status=unavailable";

// A group's reusable share link. It hands the token to the same claim flow as
// email invitations.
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
    if (!(await isGroupShareLinkActive(db, { rawToken: token, secret }))) {
      return privateRedirect(request, UNAVAILABLE_PATH);
    }
    return redirectToInvitationClaim(request, token);
  } catch {
    return privateRedirect(request, UNAVAILABLE_PATH);
  }
}
