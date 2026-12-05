import { sql } from "drizzle-orm";

import { members } from "@/db/schema";

/**
 * Lists a group's members in the order they were added. Without this, SQLite
 * may walk the (group_id, user_id) index and list unlinked members first.
 */
export const memberInsertionOrder = sql`${members}.rowid`;
