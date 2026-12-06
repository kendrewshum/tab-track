import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, describe, expect, it } from "vitest";

import {
  groupAccess,
  groupInvitations,
  groupShareLinks,
  groups,
  members,
  users,
} from "@/db/schema";
import { createGroupShareLinkToken } from "@/lib/group-share-link-token";
import {
  createGroupShareLink,
  findGroupShareLinkId,
  isGroupShareLinkActive,
  joinGroupWithShareLink,
  resetGroupShareLink,
  turnOffGroupShareLink,
} from "@/lib/server/group-share-links";

const secret = "test-secret";
const now = 1_700_000_000_000;
const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

async function createTestDatabase() {
  const tempDir = mkdtempSync(path.join(tmpdir(), "tab-track-share-links-"));
  const client = createClient({ url: `file:${path.join(tempDir, "test.db")}` });
  const db = drizzle(client, {
    schema: { groupAccess, groupInvitations, groupShareLinks, groups, members, users },
  });
  cleanups.push(() => {
    client.close();
    rmSync(tempDir, { force: true, recursive: true });
  });
  await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });

  await db.insert(users).values([
    { id: "owner", email: "owner@example.com", displayName: "Olive", passwordHash: "hash" },
    { id: "sam", email: "sam@example.com", displayName: "Sam Lee", passwordHash: "hash" },
  ]);
  await db.insert(groups).values([
    { id: "group-a", name: "Group A", createdByUserId: "owner" },
    { id: "group-b", name: "Group B", createdByUserId: "owner" },
  ]);
  await db.insert(groupAccess).values([
    { id: "access-owner-a", groupId: "group-a", userId: "owner", role: "owner" },
    { id: "access-owner-b", groupId: "group-b", userId: "owner", role: "owner" },
  ]);
  await db.insert(members).values([
    { id: "a-olive", groupId: "group-a", name: "Olive", userId: "owner" },
    { id: "a-sam", groupId: "group-a", name: "sam lee", userId: null },
  ]);
  return db;
}

type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>;

function idSequence() {
  let next = 0;
  return () => `generated-${(next += 1)}`;
}

async function turnOnLink(db: TestDatabase, groupId: string, linkId: string) {
  await createGroupShareLink(db, {
    groupId,
    userId: "owner",
    now,
    generateLinkId: () => linkId,
  });
  return createGroupShareLinkToken(linkId, secret);
}

async function resetLink(db: TestDatabase, groupId: string, linkId: string) {
  await resetGroupShareLink(db, {
    groupId,
    userId: "owner",
    now,
    generateLinkId: () => linkId,
  });
  return createGroupShareLinkToken(linkId, secret);
}

function join(db: TestDatabase, rawToken: string, userId = "sam") {
  return joinGroupWithShareLink(db, {
    rawToken,
    secret,
    userId,
    now,
    generateId: idSequence(),
  });
}

async function accessFor(db: TestDatabase, groupId: string, userId: string) {
  return db
    .select({ role: groupAccess.role })
    .from(groupAccess)
    .where(and(eq(groupAccess.groupId, groupId), eq(groupAccess.userId, userId)));
}

async function membersOf(db: TestDatabase, groupId: string, userId: string) {
  return db
    .select({ id: members.id, name: members.name })
    .from(members)
    .where(and(eq(members.groupId, groupId), eq(members.userId, userId)));
}

describe("group share links", () => {
  it("is off until the owner creates it, then keeps one link per group", async () => {
    const db = await createTestDatabase();
    expect(await findGroupShareLinkId(db, "group-a")).toBeNull();

    await turnOnLink(db, "group-a", "link-1");
    await turnOnLink(db, "group-b", "link-b");

    expect(await findGroupShareLinkId(db, "group-a")).toBe("link-1");
    expect(await findGroupShareLinkId(db, "group-b")).toBe("link-b");
    expect(await db.select().from(groupShareLinks)).toHaveLength(2);
  });

  it("keeps the current link when it is created again, and replaces it on reset", async () => {
    const db = await createTestDatabase();
    const firstToken = await turnOnLink(db, "group-a", "link-1");

    await turnOnLink(db, "group-a", "link-2");
    expect(await findGroupShareLinkId(db, "group-a")).toBe("link-1");
    expect(await isGroupShareLinkActive(db, { rawToken: firstToken, secret })).toBe(true);

    await resetLink(db, "group-a", "link-3");
    expect(await findGroupShareLinkId(db, "group-a")).toBe("link-3");
    expect(await isGroupShareLinkActive(db, { rawToken: firstToken, secret })).toBe(false);
  });

  it("lets a new account join under its own name, matching an unclaimed member", async () => {
    const db = await createTestDatabase();
    const token = await turnOnLink(db, "group-a", "link-1");

    expect(await isGroupShareLinkActive(db, { rawToken: token, secret })).toBe(true);
    await expect(join(db, token)).resolves.toEqual({ kind: "joined", groupId: "group-a" });

    expect(await accessFor(db, "group-a", "sam")).toEqual([{ role: "member" }]);
    expect(await membersOf(db, "group-a", "sam")).toEqual([{ id: "a-sam", name: "sam lee" }]);
  });

  it("creates a member from the display name when nothing matches", async () => {
    const db = await createTestDatabase();
    const token = await turnOnLink(db, "group-b", "link-b");

    await join(db, token);

    expect(await membersOf(db, "group-b", "sam")).toEqual([
      { id: "generated-2", name: "Sam Lee" },
    ]);
  });

  it("grants access but leaves the name for the person to pick when nothing matches", async () => {
    const db = await createTestDatabase();
    await db.update(users).set({ displayName: "Samantha" }).where(eq(users.id, "sam"));
    const token = await turnOnLink(db, "group-a", "link-1");

    await expect(join(db, token)).resolves.toEqual({ kind: "joined", groupId: "group-a" });

    expect(await accessFor(db, "group-a", "sam")).toEqual([{ role: "member" }]);
    expect(await membersOf(db, "group-a", "sam")).toEqual([]);
  });

  it("changes nothing when the account opens the link again", async () => {
    const db = await createTestDatabase();
    const token = await turnOnLink(db, "group-a", "link-1");

    await join(db, token);
    await expect(join(db, token)).resolves.toEqual({ kind: "joined", groupId: "group-a" });

    expect(await accessFor(db, "group-a", "sam")).toHaveLength(1);
    expect(await membersOf(db, "group-a", "sam")).toHaveLength(1);
  });

  it("leaves the owner's access and member alone", async () => {
    const db = await createTestDatabase();
    const token = await turnOnLink(db, "group-a", "link-1");

    await join(db, token, "owner");

    expect(await accessFor(db, "group-a", "owner")).toEqual([{ role: "owner" }]);
    expect(await membersOf(db, "group-a", "owner")).toEqual([{ id: "a-olive", name: "Olive" }]);
  });

  it("stops the old link working after a reset, while the new one works", async () => {
    const db = await createTestDatabase();
    const oldToken = await turnOnLink(db, "group-a", "link-1");
    const newToken = await resetLink(db, "group-a", "link-2");

    expect(await isGroupShareLinkActive(db, { rawToken: oldToken, secret })).toBe(false);
    await expect(join(db, oldToken)).resolves.toEqual({ kind: "unavailable" });
    expect(await accessFor(db, "group-a", "sam")).toEqual([]);

    await expect(join(db, newToken)).resolves.toEqual({ kind: "joined", groupId: "group-a" });
  });

  it("stops the link working once turned off, without touching existing access", async () => {
    const db = await createTestDatabase();
    const token = await turnOnLink(db, "group-a", "link-1");
    await join(db, token);

    await turnOffGroupShareLink(db, "group-a");

    expect(await findGroupShareLinkId(db, "group-a")).toBeNull();
    expect(await isGroupShareLinkActive(db, { rawToken: token, secret })).toBe(false);
    expect(await accessFor(db, "group-a", "sam")).toEqual([{ role: "member" }]);
  });

  it("rejects a forged token for a real link id", async () => {
    const db = await createTestDatabase();
    await turnOnLink(db, "group-a", "link-1");
    const forged = createGroupShareLinkToken("link-1", "wrong-secret");

    expect(await isGroupShareLinkActive(db, { rawToken: forged, secret })).toBe(false);
    await expect(join(db, forged)).resolves.toEqual({ kind: "unavailable" });
    expect(await accessFor(db, "group-a", "sam")).toEqual([]);
  });

  it("is removed with its group", async () => {
    const db = await createTestDatabase();
    await turnOnLink(db, "group-a", "link-1");

    await db.delete(groups).where(eq(groups.id, "group-a"));

    expect(await db.select().from(groupShareLinks)).toEqual([]);
  });
});
