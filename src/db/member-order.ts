import { eq, sql } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

import { members } from "@/db/schema";

/**
 * Lists a group's members in the order they were added. Without an explicit
 * order, SQLite may walk the (group_id, user_id) index and list unlinked
 * members before linked ones.
 */
export function listGroupMembers<TSchema extends Record<string, unknown>>(
  db: LibSQLDatabase<TSchema>,
  groupId: string,
) {
  return db
    .select()
    .from(members)
    .where(eq(members.groupId, groupId))
    .orderBy(sql`${members}.rowid`);
}
