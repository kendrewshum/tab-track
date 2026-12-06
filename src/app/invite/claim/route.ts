import { cookies } from "next/headers";

import { db } from "@/db";
import { createAuthAttemptStore } from "@/lib/server/auth-attempt-store";
import { createAuthRateLimiter } from "@/lib/server/auth-rate-limit";
import { getTrustedRequestSource } from "@/lib/server/auth-request-source";
import {
  GROUP_INVITATION_COOKIE_NAME,
  getGroupInvitationCookieOptions,
  privateRedirect as basePrivateRedirect,
} from "@/lib/server/group-invitation-cookie";
import { completePendingJoin } from "@/lib/server/pending-group-join";
import { getCurrentUser } from "@/lib/server/session";
import { generateId } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const UNAVAILABLE_PATH = "/invite/result?status=unavailable";

type RedirectOptions = {
  deleteInvitationCookie?: boolean;
  retryAfterSeconds?: number;
};

function privateRedirect(
  request: Request,
  path: string,
  options: RedirectOptions = {},
) {
  const response = basePrivateRedirect(request, path);

  if (options.deleteInvitationCookie) {
    response.cookies.set(
      GROUP_INVITATION_COOKIE_NAME,
      "",
      getGroupInvitationCookieOptions(0, request.url),
    );
  }
  if (options.retryAfterSeconds !== undefined) {
    response.headers.set(
      "Retry-After",
      String(options.retryAfterSeconds),
    );
  }

  return response;
}

export async function GET(request: Request) {
  try {
    const cookieStore = await cookies();
    const rawToken = cookieStore.get(
      GROUP_INVITATION_COOKIE_NAME,
    )?.value;
    const secret = process.env.AUTH_SECRET;
    if (!rawToken || !secret?.trim()) {
      return privateRedirect(request, UNAVAILABLE_PATH, {
        deleteInvitationCookie: Boolean(rawToken),
      });
    }

    const user = await getCurrentUser();
    if (!user) {
      return privateRedirect(request, "/login?invitation=1");
    }

    const limiter = createAuthRateLimiter({
      store: createAuthAttemptStore(db),
      secret,
    });
    const attempt = await limiter.reserve({
      action: "claim",
      identity: user.email,
      source: await getTrustedRequestSource(),
    });
    if (!attempt.allowed) {
      return privateRedirect(request, UNAVAILABLE_PATH, {
        retryAfterSeconds: attempt.retryAfterSeconds,
      });
    }

    const result = await completePendingJoin(db, {
      rawToken,
      secret,
      user,
      now: Date.now(),
      generateId,
    });

    if (result.kind === "joined") {
      try {
        await limiter.succeed(attempt.reservation);
      } catch {
        // The invitation claim is already durable. Rate-limit cleanup is
        // best-effort and must not replace the successful claim response.
      }
      return privateRedirect(
        request,
        `/groups/${encodeURIComponent(result.groupId)}`,
        { deleteInvitationCookie: true },
      );
    }

    if (result.kind === "account-mismatch") {
      return privateRedirect(
        request,
        "/invite/result?status=account-mismatch",
      );
    }

    return privateRedirect(request, UNAVAILABLE_PATH, {
      deleteInvitationCookie: true,
    });
  } catch {
    // Operational failures are deliberately not retried here. Retaining the
    // cookie lets the visitor try the same link again later.
    return privateRedirect(request, UNAVAILABLE_PATH);
  }
}
