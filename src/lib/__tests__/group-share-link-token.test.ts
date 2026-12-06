import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  createGroupShareLinkToken,
  generateGroupShareLinkId,
  getGroupShareLinkPath,
  isGroupShareLinkToken,
  verifyGroupShareLinkToken,
} from "@/lib/group-share-link-token";

const secret = "test-secret";

describe("group share link tokens", () => {
  it("round-trips a link id through its signed token", () => {
    const linkId = generateGroupShareLinkId();
    const token = createGroupShareLinkToken(linkId, secret);

    expect(token.startsWith(`${linkId}.`)).toBe(true);
    expect(verifyGroupShareLinkToken(token, secret)).toBe(linkId);
  });

  it("gives the same link every time for the same link id", () => {
    expect(getGroupShareLinkPath("link-1", secret)).toBe(
      getGroupShareLinkPath("link-1", secret),
    );
    expect(getGroupShareLinkPath("link-1", secret)).toMatch(/^\/join\/link-1\.[\w-]+$/);
  });

  it("rejects a token signed with another secret", () => {
    const token = createGroupShareLinkToken("link-1", "other-secret");
    expect(verifyGroupShareLinkToken(token, secret)).toBeNull();
  });

  it("rejects a signature moved onto another link id", () => {
    const signature = createGroupShareLinkToken("link-1", secret).split(".")[1];
    expect(verifyGroupShareLinkToken(`link-2.${signature}`, secret)).toBeNull();
  });

  it.each(["", "link-1", "link-1.", ".abc", "a.b.c", "link-1.not-a-signature"])(
    "rejects malformed token %j",
    (token) => {
      expect(verifyGroupShareLinkToken(token, secret)).toBeNull();
    },
  );

  it("tells share link tokens apart from email invitation tokens", () => {
    expect(isGroupShareLinkToken(createGroupShareLinkToken("link-1", secret))).toBe(true);
    // Email invitation tokens were 32 random bytes in base64url.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      expect(isGroupShareLinkToken(randomBytes(32).toString("base64url"))).toBe(false);
    }
  });
});
