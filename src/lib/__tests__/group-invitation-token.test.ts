import { createHmac } from "node:crypto";

import { describe, expect, test } from "vitest";

import {
  GROUP_INVITATION_COOKIE_TTL_SECONDS,
  hashGroupInvitationToken,
} from "@/lib/group-invitation-token";

describe("hashGroupInvitationToken", () => {
  test("returns the expected lowercase hexadecimal HMAC-SHA-256", () => {
    const token = "raw-invitation-token";
    const secret = "secret-1";

    const hash = hashGroupInvitationToken(token, secret);

    expect(hash).toBe(createHmac("sha256", secret).update(token).digest("hex"));
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toContain(token);
  });

  test("changes when either the token or secret changes", () => {
    const hash = hashGroupInvitationToken("token-1", "secret-1");

    expect(hashGroupInvitationToken("token-2", "secret-1")).not.toBe(hash);
    expect(hashGroupInvitationToken("token-1", "secret-2")).not.toBe(hash);
  });
});

describe("invitation cookie lifetime", () => {
  test("is thirty minutes", () => {
    expect(GROUP_INVITATION_COOKIE_TTL_SECONDS).toBe(30 * 60);
  });
});
