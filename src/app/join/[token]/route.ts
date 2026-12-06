import { NextResponse } from "next/server";

import { db } from "@/db";
import {
  GROUP_INVITATION_COOKIE_NAME,
  GROUP_INVITATION_COOKIE_TTL_SECONDS,
  getGroupInvitationCookieOptions,
} from "@/lib/server/group-invitation-cookie";
import { isGroupShareLinkActive } from "@/lib/server/group-share-links";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const UNAVAILABLE_PATH = "/invite/result?status=unavailable";

function privateRedirect(request: Request, path: string) {
  const response = NextResponse.redirect(new URL(path, request.url));
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

// A group's reusable share link. It hands the token to the same claim flow as
// email invitations (cookie, then /invite/claim), which signs the visitor in
// or up first when needed.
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

    const response = privateRedirect(request, "/invite/claim");
    response.cookies.set(
      GROUP_INVITATION_COOKIE_NAME,
      token,
      getGroupInvitationCookieOptions(
        GROUP_INVITATION_COOKIE_TTL_SECONDS,
        request.url,
      ),
    );
    return response;
  } catch {
    return privateRedirect(request, UNAVAILABLE_PATH);
  }
}
