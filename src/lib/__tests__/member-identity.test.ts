import { describe, expect, it } from "vitest";

import {
  FALLBACK_MEMBER_NAME,
  findUniqueNameMatch,
  normalizeMemberName,
  toMemberName,
} from "@/lib/member-identity";

describe("normalizeMemberName", () => {
  it("ignores case, surrounding space, and repeated inner space", () => {
    expect(normalizeMemberName("  Mary   Jane ")).toBe("mary jane");
  });
});

describe("toMemberName", () => {
  it("tidies whitespace but keeps the account's casing", () => {
    expect(toMemberName("  Mary   Jane ")).toBe("Mary Jane");
  });

  it.each([null, undefined, "", "   "])("falls back when the display name is %j", (value) => {
    expect(toMemberName(value)).toBe(FALLBACK_MEMBER_NAME);
  });
});

describe("findUniqueNameMatch", () => {
  const members = [
    { id: "a", name: "Alex" },
    { id: "b", name: "Bea" },
    { id: "c", name: "bea " },
  ];

  it("returns the only unclaimed member with the same name", () => {
    expect(findUniqueNameMatch("ALEX", members)).toEqual({ id: "a", name: "Alex" });
  });

  it("never matches an ambiguous name", () => {
    expect(findUniqueNameMatch("Bea", members)).toBeNull();
  });

  it("does not match a blank display name to anything", () => {
    expect(findUniqueNameMatch("  ", [{ id: "x", name: "" }])).toBeNull();
  });

  it("does not treat a partial name as a match", () => {
    expect(findUniqueNameMatch("Alexandra", members)).toBeNull();
  });
});
