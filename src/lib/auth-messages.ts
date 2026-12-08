export const LOGIN_MISMATCH_MESSAGE =
  "That email and password don't match. Check them and try again.";

/** For sign-in failures that aren't about the credentials, such as a database outage. */
export const LOGIN_FAILED_MESSAGE =
  "We couldn't sign you in right now. Try again in a moment.";

/**
 * Tells someone they hit the attempt limit and roughly how long to wait.
 * Safe to show for any email: the limiter counts attempts whether or not an
 * account exists, so this message says nothing about the account.
 */
export function rateLimitedMessage(
  action: "sign-in" | "sign-up",
  retryAfterSeconds: number | undefined,
): string {
  return `Too many ${action} attempts. Try again in ${formatRetryWait(retryAfterSeconds)}.`;
}

/** "about N minutes", rounded up to whole minutes and never zero. */
export function formatRetryWait(retryAfterSeconds: number | undefined): string {
  if (
    retryAfterSeconds === undefined ||
    !Number.isFinite(retryAfterSeconds) ||
    retryAfterSeconds <= 0
  ) {
    return "a few minutes";
  }

  const minutes = Math.ceil(retryAfterSeconds / 60);
  return `about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}
