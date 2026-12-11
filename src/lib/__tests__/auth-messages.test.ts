import { describe, expect, it } from "vitest";

import { formatRetryWait, rateLimitedMessage } from "@/lib/auth-messages";

describe("formatRetryWait", () => {
  it.each([
    [1, "about 1 minute"],
    [59, "about 1 minute"],
    [60, "about 1 minute"],
    [61, "about 2 minutes"],
    [900, "about 15 minutes"],
  ])("rounds %i seconds up to %s", (seconds, expected) => {
    expect(formatRetryWait(seconds)).toBe(expected);
  });

  it.each([undefined, 0, -5, Number.NaN])(
    "never shows zero minutes when the wait is %s",
    (seconds) => {
      expect(formatRetryWait(seconds)).toBe("a few minutes");
    },
  );
});

describe("rateLimitedMessage", () => {
  it("names the action and the approximate wait", () => {
    expect(rateLimitedMessage("sign-in", 840)).toBe(
      "Too many sign-in attempts. Try again in about 14 minutes.",
    );
    expect(rateLimitedMessage("sign-up", 30)).toBe(
      "Too many sign-up attempts. Try again in about 1 minute.",
    );
  });
});
