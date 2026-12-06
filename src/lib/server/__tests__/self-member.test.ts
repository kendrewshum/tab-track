import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, describe, expect, it } from "vitest";

import { groupAccess, groupInvitations, groups, members, users } from "@/db/schema";
import {
  claimSelfMember,
  ensureSelfMember,
  ensureSelfMemberOrAsk,
  listReservedMemberIds,
} from "@/lib/server/self-member";

const cleanups: Array<() => void> = [];
const now = 1_700_000_000_000;

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

async function createTestDatabase() {
  const tempDir = mkdtempSync(path.join(tmpdir(), "tab-track-self-member-"));
  const client = createClient({ url: `file:${path.join(tempDir, "test.db")}` });
  const db = drizzle(client, { schema: { groupAccess, groupInvitations, groups, members, users } });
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

type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>;

async function reserveMember(
  db: TestDatabase,
  memberId: string,
  overrides: Partial<typeof groupInvitations.$inferInsert> = {},
) {
  await db.insert(groupInvitations).values({
    id: `invitation-${memberId}`,
    groupId: "group-a",
    email: `${memberId}@example.com`,
    memberId,
    tokenHash: `hash-${memberId}`,
    expiresAt: now + 1_000,
    createdAt: now - 1_000,
    updatedAt: now - 1_000,
    ...overrides,
  });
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
      ensureSelfMember(db, { groupId: "group-a", userId: "sam", now, generateId: idSequence() }),
    ).resolves.toEqual({ id: "generated-1", name: "Sam Lee" });
    await expect(membersOf(db, "sam")).resolves.toEqual([
      { id: "generated-1", groupId: "group-a", name: "Sam Lee" },
    ]);
  });

  it("links the matching unclaimed member, without reaching into other groups", async () => {
    const db = await createTestDatabase();

    await expect(
      ensureSelfMember(db, { groupId: "group-b", userId: "sam", now, generateId: idSequence() }),
    ).resolves.toEqual({ id: "b-sam", name: "sam lee" });
    await expect(membersOf(db, "sam")).resolves.toEqual([
      { id: "b-sam", groupId: "group-b", name: "sam lee" },
    ]);
  });

  it("creates a new member rather than guessing between two matches", async () => {
    const db = await createTestDatabase();
    await db.insert(members).values({ id: "b-sam-2", groupId: "group-b", name: "Sam Lee" });

    await expect(
      ensureSelfMember(db, { groupId: "group-b", userId: "sam", now, generateId: idSequence() }),
    ).resolves.toEqual({ id: "generated-1", name: "Sam Lee" });
  });

  it("never takes a member already linked to another account", async () => {
    const db = await createTestDatabase();
    await db.update(users).set({ displayName: "Other" }).where(eq(users.id, "sam"));

    await expect(
      ensureSelfMember(db, { groupId: "group-a", userId: "sam", now, generateId: idSequence() }),
    ).resolves.toEqual({ id: "generated-1", name: "Other" });
    await expect(membersOf(db, "other")).resolves.toEqual([
      { id: "a-other", groupId: "group-a", name: "Other" },
    ]);
  });

  it("keeps an existing link and creates nothing on repeat", async () => {
    const db = await createTestDatabase();
    const generateId = idSequence();

    await ensureSelfMember(db, { groupId: "group-a", userId: "sam", now, generateId });
    await expect(
      ensureSelfMember(db, { groupId: "group-a", userId: "sam", now, generateId }),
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
        now, generateId: idSequence(),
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
        now, generateId: idSequence(),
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
        now, generateId: idSequence(),
      }),
    ).resolves.toEqual({ id: "a-open", name: "Alex" });
  });
});

describe("ensureSelfMemberOrAsk", () => {
  const input = (groupId: string) => ({
    groupId,
    userId: "sam",
    now,
    generateId: idSequence(),
  });

  it("leaves the account unlinked when unclaimed names exist but none match", async () => {
    const db = await createTestDatabase();

    await expect(ensureSelfMemberOrAsk(db, input("group-a"))).resolves.toBeNull();
    await expect(membersOf(db, "sam")).resolves.toEqual([]);
  });

  it("still links a unique name match without asking", async () => {
    const db = await createTestDatabase();

    await expect(ensureSelfMemberOrAsk(db, input("group-b"))).resolves.toEqual({
      id: "b-sam",
      name: "sam lee",
    });
  });

  it("asks rather than guessing between two matching names", async () => {
    const db = await createTestDatabase();
    await db.insert(members).values({ id: "b-sam-2", groupId: "group-b", name: "Sam Lee" });

    await expect(ensureSelfMemberOrAsk(db, input("group-b"))).resolves.toBeNull();
    await expect(membersOf(db, "sam")).resolves.toEqual([]);
  });

  it("adds the account under its own name when there is nobody to choose", async () => {
    const db = await createTestDatabase();
    await reserveMember(db, "a-open");

    await expect(ensureSelfMemberOrAsk(db, input("group-a"))).resolves.toEqual({
      id: "generated-1",
      name: "Sam Lee",
    });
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
        now, generateId: idSequence(),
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
      claimSelfMember(db, { groupId: "group-a", userId: "sam", memberId, now, generateId: idSequence() }),
    ).resolves.toBe(false);
    await expect(membersOf(db, "sam")).resolves.toEqual([]);
  });

  it("adds the account under its display name when it is not listed", async () => {
    const db = await createTestDatabase();

    await expect(
      claimSelfMember(db, { groupId: "group-a", userId: "sam", memberId: null, now, generateId: idSequence() }),
    ).resolves.toBe(true);
    await expect(membersOf(db, "sam")).resolves.toEqual([
      { id: "generated-1", groupId: "group-a", name: "Sam Lee" },
    ]);
  });

  it("does nothing once the account already has a member", async () => {
    const db = await createTestDatabase();
    await claimSelfMember(db, { groupId: "group-a", userId: "sam", memberId: "a-open", now, generateId: idSequence() });

    await expect(
      claimSelfMember(db, { groupId: "group-a", userId: "sam", memberId: null, now, generateId: idSequence() }),
    ).resolves.toBe(true);
    await expect(membersOf(db, "sam")).resolves.toHaveLength(1);
  });
});

describe("reserved members", () => {
  it("counts only members of active invitations in the group", async () => {
    const db = await createTestDatabase();
    await db.insert(members).values([
      { id: "a-expired", groupId: "group-a", name: "Expired" },
      { id: "a-claimed", groupId: "group-a", name: "Claimed" },
      { id: "a-cancelled", groupId: "group-a", name: "Cancelled" },
    ]);
    await reserveMember(db, "a-open");
    await reserveMember(db, "a-expired", { expiresAt: now });
    await reserveMember(db, "a-claimed", { claimedAt: now - 1 });
    await reserveMember(db, "a-cancelled", { cancelledAt: now - 1 });
    await reserveMember(db, "b-sam", { groupId: "group-b" });

    await expect(listReservedMemberIds(db, "group-a", now)).resolves.toEqual(
      new Set(["a-open"]),
    );
  });

  it("does not name-match a member another invitation reserves", async () => {
    const db = await createTestDatabase();
    await db.insert(members).values({ id: "a-sam", groupId: "group-a", name: "Sam Lee" });
    await reserveMember(db, "a-sam");

    await expect(
      ensureSelfMember(db, { groupId: "group-a", userId: "sam", now, generateId: idSequence() }),
    ).resolves.toEqual({ id: "generated-1", name: "Sam Lee" });
    await expect(membersOf(db, "other")).resolves.toHaveLength(1);
    const [reserved] = await db
      .select({ userId: members.userId })
      .from(members)
      .where(eq(members.id, "a-sam"));
    expect(reserved?.userId).toBeNull();
  });

  it("still links a reserved member when it is the preferred one", async () => {
    const db = await createTestDatabase();
    await reserveMember(db, "a-open");

    await expect(
      ensureSelfMember(db, {
        groupId: "group-a",
        userId: "sam",
        preferredMemberId: "a-open",
        now,
        generateId: idSequence(),
      }),
    ).resolves.toEqual({ id: "a-open", name: "Alex" });
  });

  it("refuses to let someone else claim a reserved member from the card", async () => {
    const db = await createTestDatabase();
    await reserveMember(db, "a-open");

    await expect(
      claimSelfMember(db, {
        groupId: "group-a",
        userId: "sam",
        memberId: "a-open",
        now,
        generateId: idSequence(),
      }),
    ).resolves.toBe(false);
    await expect(membersOf(db, "sam")).resolves.toEqual([]);
  });
});
