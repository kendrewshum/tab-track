import { describe, expect, it } from "vitest";

import { safeNextPath, withNextPath } from "@/lib/safe-next-path";

describe("safeNextPath", () => {
  it.each([
    "/",
    "/groups/abc123",
    "/groups/abc123/expenses/new",
    "/groups/abc123/settle?from=home",
  ])("keeps the same-origin path %s", (path) => {
    expect(safeNextPath(path)).toBe(path);
  });

  it.each([
    ["an absolute URL", "https://evil.example"],
    ["a protocol-relative URL", "//evil.example"],
    ["a backslash protocol-relative URL", "/\\evil.example"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a relative path without a leading slash", "groups/abc123"],
    ["a dot segment hiding a second slash", "/.//evil.example"],
    ["a parent segment hiding a second slash", "/a/..//evil.example"],
    ["a dot segment hiding a backslash", "/./\\evil.example"],
    ["a tab hiding a second slash", "/\t/evil.example"],
    ["a newline hiding a second slash", "/\n/evil.example"],
    ["the sign-in page, which would loop", "/login"],
    ["the sign-up page with a query", "/signup?next=%2Fgroups"],
    ["the sign-in page with a trailing slash", "/login/"],
    ["an empty string", ""],
    ["a missing value", null],
    ["a non-string value", 42],
  ])("falls back to / for %s", (_label, value) => {
    expect(safeNextPath(value)).toBe("/");
  });
});

describe("withNextPath", () => {
  it("adds an encoded next parameter", () => {
    expect(withNextPath("/login", "/groups/abc?x=1")).toBe(
      "/login?next=%2Fgroups%2Fabc%3Fx%3D1",
    );
  });

  it("leaves the path alone when next is the home page", () => {
    expect(withNextPath("/signup", "/")).toBe("/signup");
  });
});
