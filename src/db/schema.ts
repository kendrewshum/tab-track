import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { CREATE_ACTION_KINDS } from "@/lib/idempotency";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    passwordHash: text("password_hash").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (table) => ({
    emailUniqueIndex: uniqueIndex("users_email_unique").on(table.email),
  })
);

export const groups = sqliteTable("groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdByUserId: text("created_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: text("created_at")
    .notNull()
    .default(sql`(datetime('now'))`),
});

export const groupAccess = sqliteTable(
  "group_access",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "member"] }).notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (table) => ({
    groupUserUniqueIndex: uniqueIndex("group_access_group_user_unique").on(
      table.groupId,
      table.userId
    ),
    userIdIdx: index("group_access_user_id_idx").on(table.userId),
  })
);

export const members = sqliteTable(
  "members",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (table) => ({
    groupUserUniqueIndex: uniqueIndex("members_group_user_unique").on(
      table.groupId,
      table.userId
    ),
  })
);

export const groupInvitations = sqliteTable(
  "group_invitations",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role", { enum: ["member"] }).notNull().default("member"),
    memberId: text("member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: integer("expires_at").notNull(),
    claimedAt: integer("claimed_at"),
    claimedByUserId: text("claimed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    cancelledAt: integer("cancelled_at"),
    cancelledByUserId: text("cancelled_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => ({
    roleCheck: check(
      "group_invitations_role_check",
      sql`${table.role} = 'member'`,
    ),
    groupEmailUniqueIndex: uniqueIndex("group_invitations_group_email_unique").on(
      table.groupId,
      table.email,
    ),
    tokenHashUniqueIndex: uniqueIndex("group_invitations_token_hash_unique").on(
      table.tokenHash,
    ),
    expiresAtIdx: index("group_invitations_expires_at_idx").on(table.expiresAt),
  }),
);

// One reusable join link per group. The link's token is derived from `id`
// with AUTH_SECRET (see src/lib/group-share-link-token.ts), so the owner can
// copy it again at any time while the database alone cannot forge it.
// Resetting the link replaces the row; turning it off deletes it.
export const groupShareLinks = sqliteTable(
  "group_share_links",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at").notNull(),
  },
  (table) => ({
    groupUniqueIndex: uniqueIndex("group_share_links_group_unique").on(
      table.groupId,
    ),
  }),
);

export const expenses = sqliteTable(
  "expenses",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    description: text("description").notNull(),
    amount: real("amount").notNull(),
    paidById: text("paid_by_id")
      .notNull()
      .references(() => members.id),
    splitType: text("split_type", {
      enum: ["equal", "shares", "percentage", "exact"],
    }).notNull(),
    date: text("date").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
    deletedAt: text("deleted_at"),
    deletedByUserId: text("deleted_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (table) => ({
    groupIdDateIdx: index("expenses_group_id_date_idx").on(
      table.groupId,
      table.date
    ),
  })
);

export const expenseSplits = sqliteTable(
  "expense_splits",
  {
    id: text("id").primaryKey(),
    expenseId: text("expense_id")
      .notNull()
      .references(() => expenses.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => members.id),
    amount: real("amount").notNull(),
  },
  (table) => ({
    expenseIdIdx: index("expense_splits_expense_id_idx").on(table.expenseId),
  })
);

export const expenseRevisions = sqliteTable(
  "expense_revisions",
  {
    id: text("id").primaryKey(),
    expenseId: text("expense_id")
      .notNull()
      .references(() => expenses.id, { onDelete: "cascade" }),
    beforeSnapshot: text("before_snapshot").notNull(),
    afterSnapshot: text("after_snapshot").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (table) => ({
    expenseIdIdx: index("expense_revisions_expense_id_idx").on(table.expenseId),
  })
);

export const settlements = sqliteTable(
  "settlements",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    paidById: text("paid_by_id")
      .notNull()
      .references(() => members.id),
    paidToId: text("paid_to_id")
      .notNull()
      .references(() => members.id),
    amount: real("amount").notNull(),
    note: text("note"),
    reversalOfSettlementId: text("reversal_of_settlement_id"),
    date: text("date").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (table) => [
    foreignKey({
      columns: [table.reversalOfSettlementId],
      foreignColumns: [table.id],
    }),
    index("settlements_group_id_date_idx").on(table.groupId, table.date),
    index("settlements_reversal_of_settlement_id_idx").on(
      table.reversalOfSettlementId
    ),
  ]
);

export const idempotentSubmissions = sqliteTable(
  "idempotent_submissions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    actionKind: text("action_kind", {
      enum: CREATE_ACTION_KINDS,
    }).notNull(),
    submissionToken: text("submission_token").notNull(),
    redirectPath: text("redirect_path").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (table) => ({
    userActionTokenUniqueIndex: uniqueIndex(
      "idempotent_submissions_user_action_token_unique"
    ).on(table.userId, table.actionKind, table.submissionToken),
  })
);

export const authAttempts = sqliteTable(
  "auth_attempts",
  {
    bucketKey: text("bucket_key").primaryKey(),
    failureCount: integer("failure_count").notNull(),
    windowStartedAt: integer("window_started_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => ({
    expiresAtIdx: index("auth_attempts_expires_at_idx").on(table.expiresAt),
  }),
);
