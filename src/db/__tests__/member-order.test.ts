import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, describe, expect, it } from "vitest";

import { memberInsertionOrder } from "@/db/member-order";
import { groups, members, users } from "@/db/schema";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

describe("memberInsertionOrder", () => {
  it("lists a linked creator before unlinked members added after it", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "tab-track-member-order-"));
    const client = createClient({ url: `file:${path.join(tempDir, "test.db")}` });
    const db = drizzle(client, { schema: { groups, members, users } });
    cleanups.push(() => {
      client.close();
      rmSync(tempDir, { force: true, recursive: true });
    });
    await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });

    await db.insert(users).values({
      id: "zz-user",
      email: "creator@example.com",
      displayName: "Creator",
      passwordHash: "hash",
    });
    await db.insert(groups).values({ id: "group", name: "Group" });
    await db.insert(members).values([
      { id: "m-creator", groupId: "group", name: "Creator", userId: "zz-user" },
      { id: "m-bob", groupId: "group", name: "Bob" },
      { id: "m-carol", groupId: "group", name: "Carol" },
    ]);

    const rows = await db
      .select({ name: members.name })
      .from(members)
      .where(eq(members.groupId, "group"))
      .orderBy(memberInsertionOrder);

    expect(rows.map((row) => row.name)).toEqual(["Creator", "Bob", "Carol"]);
  });
});
