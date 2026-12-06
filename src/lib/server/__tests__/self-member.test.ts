import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, describe, expect, it } from "vitest";

import { groupAccess, groups, members, users } from "@/db/schema";
import { claimSelfMember, ensureSelfMember } from "@/lib/server/self-member";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

async function createTestDatabase() {
  const tempDir = mkdtempSync(path.join(tmpdir(), "tab-track-self-member-"));
  const client = createClient({ url: `file:${path.join(tempDir, "test.db")}` });
  const db = drizzle(client, { schema: { groupAccess, groups, members, users } });
  cleanups.push(() => {
    client.close();
    rmSync(tempDir, { force: true, recursive: true });
  });
  await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });

  await db.insert(users).values([
    { id: "sam", email: "sam@example.com", displayName: "Sam Lee", passwordHash: "hash" },
    { id: "other", email: "other@example.com", displayName: "Other", passwordHash: "hash" },
  ]);
  await db.insert(groups).values([
    { id: "group-a", name: "Group A" },
    { id: "group-b", name: "Group B" },
  ]);
  await db.insert(members).values([
    { id: "a-open", groupId: "group-a", name: "Alex", userId: null },
    { id: "a-other", groupId: "group-a", name: "Other", userId: "other" },
    { id: "b-sam", groupId: "group-b", name: "sam lee", userId: null },
  ]);
  return db;
}

function idSequence() {
  let next = 0;
  return () => `generated-${++next}`;
}

async function membersOf(db: Awaited<ReturnType<typeof createTestDatabase>>, userId: string) {
  return db
    .select({ id: members.id, groupId: members.groupId, name: members.name })
    .from(members)
    .where(eq(members.userId, userId));
}

describe("ensureSelfMember", () => {
  it("creates a member named after the account when nothing in the group matches", async () => {
    const db = await createTestDatabase();

    await expect(
      ensureSelfMember(db, { groupId: "group-a", userId: "sam", generateId: idSequence() }),
    ).resolves.toEqual({ id: "generated-1", name: "Sam Lee" });
    await expect(membersOf(db, "sam")).resolves.toEqual([
      { id: "generated-1", groupId: "group-a", name: "Sam Lee" },
    ]);
  });

  it("links the matching unclaimed member, without reaching into other groups", async () => {
    const db = await createTestDatabase();

    await expect(
      ensureSelfMember(db, { groupId: "group-b", userId: "sam", generateId: idSequence() }),
    ).resolves.toEqual({ id: "b-sam", name: "sam lee" });
    await expect(membersOf(db, "sam")).resolves.toEqual([
      { id: "b-sam", groupId: "group-b", name: "sam lee" },
    ]);
  });

  it("creates a new member rather than guessing between two matches", async () => {
    const db = await createTestDatabase();
    await db.insert(members).values({ id: "b-sam-2", groupId: "group-b", name: "Sam Lee" });

    await expect(
      ensureSelfMember(db, { groupId: "group-b", userId: "sam", generateId: idSequence() }),
    ).resolves.toEqual({ id: "generated-1", name: "Sam Lee" });
  });

  it("never takes a member already linked to another account", async () => {
    const db = await createTestDatabase();
    await db.update(users).set({ displayName: "Other" }).where(eq(users.id, "sam"));

    await expect(
      ensureSelfMember(db, { groupId: "group-a", userId: "sam", generateId: idSequence() }),
    ).resolves.toEqual({ id: "generated-1", name: "Other" });
    await expect(membersOf(db, "other")).resolves.toEqual([
      { id: "a-other", groupId: "group-a", name: "Other" },
    ]);
  });

  it("keeps an existing link and creates nothing on repeat", async () => {
    const db = await createTestDatabase();
    const generateId = idSequence();

    await ensureSelfMember(db, { groupId: "group-a", userId: "sam", generateId });
    await expect(
      ensureSelfMember(db, { groupId: "group-a", userId: "sam", generateId }),
    ).resolves.toEqual({ id: "generated-1", name: "Sam Lee" });
    await expect(membersOf(db, "sam")).resolves.toHaveLength(1);
  });

  it("links the preferred unclaimed member ahead of a name match", async () => {
    const db = await createTestDatabase();
    await db.insert(members).values({ id: "a-sam", groupId: "group-a", name: "Sam Lee" });

    await expect(
      ensureSelfMember(db, {
        groupId: "group-a",
        userId: "sam",
        preferredMemberId: "a-open",
        generateId: idSequence(),
      }),
    ).resolves.toEqual({ id: "a-open", name: "Alex" });
  });

  it.each([
    ["claimed by another account", "a-other"],
    ["in another group", "b-sam"],
  ])("ignores a preferred member that is %s", async (_description, preferredMemberId) => {
    const db = await createTestDatabase();

    await expect(
      ensureSelfMember(db, {
        groupId: "group-a",
        userId: "sam",
        preferredMemberId,
        generateId: idSequence(),
      }),
    ).resolves.toEqual({ id: "generated-1", name: "Sam Lee" });
    await expect(membersOf(db, "sam")).resolves.toEqual([
      { id: "generated-1", groupId: "group-a", name: "Sam Lee" },
    ]);
  });

  it("keeps an existing link rather than moving to the preferred member", async () => {
    const db = await createTestDatabase();
    await db.update(members).set({ userId: "sam" }).where(eq(members.id, "a-open"));
    await db.insert(members).values({ id: "a-new", groupId: "group-a", name: "New" });

    await expect(
      ensureSelfMember(db, {
        groupId: "group-a",
        userId: "sam",
        preferredMemberId: "a-new",
        generateId: idSequence(),
      }),
    ).resolves.toEqual({ id: "a-open", name: "Alex" });
  });
});

describe("claimSelfMember", () => {
  it("links the chosen unclaimed member", async () => {
    const db = await createTestDatabase();

    await expect(
      claimSelfMember(db, {
        groupId: "group-a",
        userId: "sam",
        memberId: "a-open",
        generateId: idSequence(),
      }),
    ).resolves.toBe(true);
    await expect(membersOf(db, "sam")).resolves.toEqual([
      { id: "a-open", groupId: "group-a", name: "Alex" },
    ]);
  });

  it.each([
    ["claimed by another account", "a-other"],
    ["in another group", "b-sam"],
    ["missing", "nope"],
  ])("refuses a member that is %s", async (_description, memberId) => {
    const db = await createTestDatabase();

    await expect(
      claimSelfMember(db, { groupId: "group-a", userId: "sam", memberId, generateId: idSequence() }),
    ).resolves.toBe(false);
    await expect(membersOf(db, "sam")).resolves.toEqual([]);
  });

  it("adds the account under its display name when it is not listed", async () => {
    const db = await createTestDatabase();

    await expect(
      claimSelfMember(db, { groupId: "group-a", userId: "sam", memberId: null, generateId: idSequence() }),
    ).resolves.toBe(true);
    await expect(membersOf(db, "sam")).resolves.toEqual([
      { id: "generated-1", groupId: "group-a", name: "Sam Lee" },
    ]);
  });

  it("does nothing once the account already has a member", async () => {
    const db = await createTestDatabase();
    await claimSelfMember(db, { groupId: "group-a", userId: "sam", memberId: "a-open", generateId: idSequence() });

    await expect(
      claimSelfMember(db, { groupId: "group-a", userId: "sam", memberId: null, generateId: idSequence() }),
    ).resolves.toBe(true);
    await expect(membersOf(db, "sam")).resolves.toHaveLength(1);
  });
});
