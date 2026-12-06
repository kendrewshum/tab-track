import { NextResponse } from "next/server";

export const GROUP_INVITATION_COOKIE_NAME =
  "tab-track-group-invitation";
export const GROUP_INVITATION_COOKIE_TTL_SECONDS = 30 * 60;

type GroupInvitationCookieEnvironment = {
  NODE_ENV?: string;
  E2E_ALLOW_INSECURE_GROUP_INVITATION_COOKIE?: string;
};

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]"
  );
}

export function getGroupInvitationCookieOptions(
  maxAge: number,
  requestUrl: string,
  environment: GroupInvitationCookieEnvironment = process.env,
) {
  const url = new URL(requestUrl);
  const allowInsecureE2E =
    environment.E2E_ALLOW_INSECURE_GROUP_INVITATION_COOKIE === "1" &&
    url.protocol === "http:" &&
    isLoopbackHostname(url.hostname);
  const secure =
    url.protocol === "https:" ||
    (environment.NODE_ENV === "production" && !allowInsecureE2E);

  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure,
    maxAge,
  };
}

/** A redirect that is never cached and does not leak the token as a referrer. */
export function privateRedirect(request: Request, path: string): NextResponse {
  const response = NextResponse.redirect(new URL(path, request.url));
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

/**
 * Stores the token in the invitation cookie and sends the visitor on to
 * /invite/claim, which signs them in or up first when needed.
 */
export function redirectToInvitationClaim(
  request: Request,
  rawToken: string,
  maxAge = GROUP_INVITATION_COOKIE_TTL_SECONDS,
): NextResponse {
  const response = privateRedirect(request, "/invite/claim");
  response.cookies.set(
    GROUP_INVITATION_COOKIE_NAME,
    rawToken,
    getGroupInvitationCookieOptions(maxAge, request.url),
  );
  return response;
}
