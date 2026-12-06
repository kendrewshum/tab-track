import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// A group share link token is `<link id>.<signature>`. The link id is the
// group_share_links primary key; the signature is an HMAC of it under
// AUTH_SECRET. The owner can be shown the same link again later, while a copy
// of the database alone is not enough to build a working link.
//
// Email invitation tokens are plain base64url and never contain ".", so the
// separator also tells the two kinds of token apart.

const SEPARATOR = ".";
const SIGNATURE_BYTES = 16;
const SIGNATURE_CONTEXT = "group-share-link:";

export function generateGroupShareLinkId(): string {
  return randomBytes(16).toString("base64url");
}

function sign(linkId: string, secret: string): Buffer {
  return createHmac("sha256", secret)
    .update(`${SIGNATURE_CONTEXT}${linkId}`)
    .digest()
    .subarray(0, SIGNATURE_BYTES);
}

export function createGroupShareLinkToken(linkId: string, secret: string): string {
  return `${linkId}${SEPARATOR}${sign(linkId, secret).toString("base64url")}`;
}

export function getGroupShareLinkPath(linkId: string, secret: string): string {
  return `/join/${createGroupShareLinkToken(linkId, secret)}`;
}

export function isGroupShareLinkToken(rawToken: string): boolean {
  return rawToken.includes(SEPARATOR);
}

/** Returns the link id when the token's signature is valid, else null. */
export function verifyGroupShareLinkToken(
  rawToken: string,
  secret: string,
): string | null {
  const parts = rawToken.split(SEPARATOR);
  if (parts.length !== 2) {
    return null;
  }

  const [linkId, signature] = parts;
  if (!linkId || !signature) {
    return null;
  }

  const expected = sign(linkId, secret);
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }

  return linkId;
}
