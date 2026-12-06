import { notFound } from "next/navigation";
import Link from "next/link";

export const dynamic = "force-dynamic";
import { Plus, ArrowRight, Pencil } from "lucide-react";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";

import { db } from "@/db";
import {
  expenseRevisions,
  expenseSplits,
  expenses,
  groupAccess,
  groupInvitations,
  groups,
  members,
  settlements,
  users,
} from "@/db/schema";
import { listGroupMembers } from "@/db/member-order";
import { calculateBalances, simplifyDebts } from "@/lib/balances";
import { getAccessManagementStatus } from "@/lib/access-management-status";
import { formatCurrency, formatDate } from "@/lib/format";
import { buildPendingInvitationRows } from "@/lib/group-invitations";
import { buildAccountMemberLinkRows } from "@/lib/member-account-links";
import { getGroupShareLinkPath } from "@/lib/group-share-link-token";
import { findGroupShareLinkId } from "@/lib/server/group-share-links";
import { listReservedMemberIds } from "@/lib/server/self-member";
import { requireGroupAccess } from "@/lib/server/session";
import {
  buildActivityArchive,
  buildActivityEvents,
  getActivityVisibleCount,
  getPostSettlementEditedExpenseIds,
} from "@/lib/history";
import { addMember, deleteExpense } from "@/app/actions";
import { generateId } from "@/lib/utils";
import { MemberAvatar } from "@/components/member-avatar";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { DeleteGroupButton } from "./delete-group-button";
import { ConfirmDeleteButton } from "./confirm-delete-button";
import { GroupShareLinkPanel } from "./group-share-link-panel";
import { InviteUserForm } from "./invite-user-form";
import { MemberAccountLinkForm } from "./member-account-link-form";
import { AccessManagementAction } from "./access-management-action";
import { AccessManagementStatus } from "./access-management-status";
import { ClaimSelfMemberCard } from "./claim-self-member-card";

type MemberRow = typeof members.$inferSelect;
type ExpenseRow = typeof expenses.$inferSelect;
type SettlementRow = typeof settlements.$inferSelect;
type ExpenseSplitRow = typeof expenseSplits.$inferSelect;
type ExpenseRevisionRow = typeof expenseRevisions.$inferSelect;

export default async function GroupPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    activity?: string | string[];
    accessManagement?: string | string[];
    selfMember?: string | string[];
  }>;
}) {
  const [{ id }, resolvedSearchParams] = await Promise.all([params, searchParams]);
  const { user, access } = await requireGroupAccess(id);
  const canManageGroup = access.role === "owner";
  const accessManagementStatus = getAccessManagementStatus(
    resolvedSearchParams.accessManagement,
  );

  const group = await db.query.groups.findFirst({ where: eq(groups.id, id) });
  if (!group) notFound();

  const [groupMembers, allGroupExpenses, groupSettlements]: [
    MemberRow[],
    ExpenseRow[],
    SettlementRow[],
  ] = await Promise.all([
    listGroupMembers(db, id),
    db
      .select()
      .from(expenses)
      .where(eq(expenses.groupId, id))
      .orderBy(expenses.date),
    db.select().from(settlements).where(eq(settlements.groupId, id)),
  ]);

  const ownerManagementData = canManageGroup
    ? await (async () => {
        const invitationQueryNow = Date.now();
        const [accessRows, invitationRows, shareLinkId] = await Promise.all([
          db
          .select({
            accessId: groupAccess.id,
            userId: groupAccess.userId,
            email: users.email,
            role: groupAccess.role,
          })
          .from(groupAccess)
          .innerJoin(users, eq(groupAccess.userId, users.id))
          .where(eq(groupAccess.groupId, id)),
          db
            .select({
              id: groupInvitations.id,
              email: groupInvitations.email,
              expiresAt: groupInvitations.expiresAt,
              memberName: members.name,
            })
            .from(groupInvitations)
            .leftJoin(
              members,
              and(
                eq(groupInvitations.memberId, members.id),
                eq(members.groupId, id),
              ),
            )
            .where(
              and(
                eq(groupInvitations.groupId, id),
                isNull(groupInvitations.claimedAt),
                isNull(groupInvitations.cancelledAt),
                gt(groupInvitations.expiresAt, invitationQueryNow),
              ),
            ),
          findGroupShareLinkId(db, id),
        ]);
        const secret = process.env.AUTH_SECRET;

        return {
          accountMemberLinkRows: buildAccountMemberLinkRows(
            accessRows,
            groupMembers,
          ),
          pendingInvitationRows: buildPendingInvitationRows(invitationRows),
          sharePath:
            shareLinkId && secret ? getGroupShareLinkPath(shareLinkId, secret) : null,
        };
      })()
    : {
        accountMemberLinkRows: [],
        pendingInvitationRows: [],
        sharePath: null,
      };
  const { accountMemberLinkRows, pendingInvitationRows, sharePath } =
    ownerManagementData;
  const inviteMemberChoices = canManageGroup
    ? groupMembers
        .filter((member) => member.userId === null)
        .map((member) => ({ id: member.id, name: member.name }))
        .sort(
          (left, right) =>
            left.name.localeCompare(right.name, "en", {
              sensitivity: "base",
            }) || left.id.localeCompare(right.id),
        )
    : [];

  const groupExpenses = allGroupExpenses.filter((expense) => expense.deletedAt === null);
  const expenseIds = allGroupExpenses.map((expense) => expense.id);
  const [groupExpenseSplits, groupExpenseRevisions]: [ExpenseSplitRow[], ExpenseRevisionRow[]] =
    await Promise.all([
    expenseIds.length > 0
      ? db.select().from(expenseSplits).where(inArray(expenseSplits.expenseId, expenseIds))
      : Promise.resolve([] as ExpenseSplitRow[]),
    expenseIds.length > 0
      ? db.select().from(expenseRevisions).where(inArray(expenseRevisions.expenseId, expenseIds))
      : Promise.resolve([] as ExpenseRevisionRow[]),
    ]);

  const splitsByExpenseId = new Map<string, ExpenseSplitRow[]>();
  for (const split of groupExpenseSplits) {
    const existing = splitsByExpenseId.get(split.expenseId);
    if (existing) {
      existing.push(split);
    } else {
      splitsByExpenseId.set(split.expenseId, [split]);
    }
  }

  const revisionsByExpenseId = new Map<string, ExpenseRevisionRow[]>();
  for (const revision of groupExpenseRevisions) {
    const existing = revisionsByExpenseId.get(revision.expenseId);
    if (existing) {
      existing.push(revision);
    } else {
      revisionsByExpenseId.set(revision.expenseId, [revision]);
    }
  }

  const expensesWithSplits = groupExpenses.map((expense) => ({
    ...expense,
    splits: splitsByExpenseId.get(expense.id) ?? [],
  }));

  const balances = calculateBalances(groupMembers, expensesWithSplits, groupSettlements);
  const debts = simplifyDebts(balances);
  const memberMap = new Map(groupMembers.map((m) => [m.id, m.name]));
  const userMemberId = groupMembers.find((m) => m.userId === user.id)?.id ?? null;
  // Only needed for the "Which one is you?" card, so skip the query otherwise.
  const reservedMemberIds =
    userMemberId === null
      ? await listReservedMemberIds(db, id, Date.now())
      : new Set<string>();
  const unclaimedMembers = groupMembers.filter(
    (member) => member.userId === null && !reservedMemberIds.has(member.id),
  );
  const totalSpend = groupExpenses.reduce((s, e) => s + e.amount, 0);
  const editedExpenseIds = new Set(groupExpenseRevisions.map((revision) => revision.expenseId));
  const postSettlementEditedExpenseIds = getPostSettlementEditedExpenseIds(
    groupExpenseRevisions,
    groupSettlements
  );
  const activityEvents = buildActivityEvents({
    expenses: allGroupExpenses.map((expense) => ({
      ...expense,
      splits: (splitsByExpenseId.get(expense.id) ?? []).map((split) => ({
        memberId: split.memberId,
        amount: split.amount,
      })),
    })),
    revisions: groupExpenseRevisions,
    settlements: groupSettlements,
  });
  const requestedActivityCount = parseActivityCountSearchParam(resolvedSearchParams.activity);
  const visibleActivityCount = getActivityVisibleCount(requestedActivityCount);
  const {
    visibleItems: visibleActivityEvents,
    hasMore: hasMoreActivity,
    nextVisibleCount: nextActivityVisibleCount,
  } = buildActivityArchive(activityEvents, visibleActivityCount);
  const settlePageHref =
    requestedActivityCount === undefined
      ? `/groups/${id}/settle`
      : `/groups/${id}/settle?activity=${visibleActivityCount}`;

  const addMemberAction = addMember.bind(null, id);
  const addMemberSubmissionToken = generateId();

  return (
    <div className="space-y-7 pb-24 sm:pb-0">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <Link href="/" className="text-sm text-brand-600 hover:text-brand-700">
            ← Groups
          </Link>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">{group.name}</h1>
          <p className="text-sm text-slate-500">
            {groupMembers.length} member{groupMembers.length !== 1 ? "s" : ""} ·{" "}
            <span className="font-mono tabular-nums">{formatCurrency(totalSpend)}</span> total
            spent
          </p>
        </div>
        <Link
          href={`/groups/${id}/expenses/new`}
          className="hidden sm:flex flex-shrink-0 items-center gap-1.5 bg-brand-600 text-white px-3 py-2 rounded-xl text-sm font-medium hover:bg-brand-700 transition-colors"
        >
          <Plus size={16} />
          Expense
        </Link>
      </div>

      {userMemberId === null && (
        <ClaimSelfMemberCard
          groupId={id}
          displayName={user.displayName}
          unclaimedMembers={unclaimedMembers}
          unavailable={resolvedSearchParams.selfMember === "unavailable"}
        />
      )}

      {/* Phone actions, pinned within thumb reach */}
      <div className="sm:hidden fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white/95 backdrop-blur px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-lg gap-2">
          {debts.length > 0 && (
            <Link
              href={settlePageHref}
              className="flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-800"
            >
              Settle
            </Link>
          )}
          <Link
            href={`/groups/${id}/expenses/new`}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-4 py-3 text-sm font-semibold text-white"
          >
            <Plus size={16} />
            Add expense
          </Link>
        </div>
      </div>

      {/* Balances */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-slate-900">Balances</h2>
          {debts.length > 0 && (
            <Link
              href={settlePageHref}
              className="flex items-center gap-1 text-sm text-brand-600 font-medium hover:text-brand-700"
            >
              Settle up <ArrowRight size={14} />
            </Link>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
          {balances.map((b) => (
            <div key={b.memberId} className="flex items-center gap-3 px-4 py-2.5">
              <MemberAvatar name={b.memberName} />
              <span className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium text-slate-800">
                <span className="truncate">{b.memberName}</span>
                {b.memberId === userMemberId && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                    you
                  </span>
                )}
              </span>
              <span
                className={`shrink-0 text-sm tabular-nums ${
                  b.net > 0.01
                    ? "font-mono font-medium text-positive"
                    : b.net < -0.01
                    ? "font-mono font-medium text-negative"
                    : "text-slate-400"
                }`}
              >
                {b.net > 0.01
                  ? `+${formatCurrency(b.net)}`
                  : b.net < -0.01
                  ? formatCurrency(b.net)
                  : "settled up"}
              </span>
            </div>
          ))}
        </div>
        {debts.length > 0 && (
          <div className="mt-3 bg-amber-50 border border-amber-100 rounded-xl px-4 py-3 space-y-1.5">
            {debts.map((d, i) => (
              <p key={i} className="text-sm text-slate-600">
                <span className="font-semibold text-slate-800">{d.fromName}</span>
                {" owes "}
                <span className="font-semibold text-slate-800">{d.toName}</span>
                {"  "}
                <span className="font-mono font-medium text-slate-900 tabular-nums">
                  {formatCurrency(d.amount)}
                </span>
              </p>
            ))}
          </div>
        )}
        {debts.length === 0 && groupExpenses.length > 0 && (
          <p className="text-center text-sm text-brand-600 font-medium mt-3">
            ✓ All settled up!
          </p>
        )}
      </section>

      {/* Expenses */}
      <section>
        <h2 className="font-semibold text-slate-900 mb-3">Expenses</h2>
        {expensesWithSplits.length === 0 ? (
          <div className="text-center py-8 px-4 bg-slate-100/70 rounded-2xl">
            <p className="text-slate-500 text-sm">No expenses yet</p>
            <Link
              href={`/groups/${id}/expenses/new`}
              className="mt-2 inline-flex items-center gap-1 text-sm text-brand-600 font-medium hover:text-brand-700"
            >
              <Plus size={14} /> Add first expense
            </Link>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            {[...expensesWithSplits].reverse().map((expense) => (
              <div key={expense.id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <ExpenseDate date={expense.date} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-medium text-slate-900 truncate">{expense.description}</p>
                      {editedExpenseIds.has(expense.id) && (
                        <span className="text-[11px] font-medium bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
                          Edited
                        </span>
                      )}
                      {postSettlementEditedExpenseIds.has(expense.id) && (
                        <span className="text-[11px] font-medium bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">
                          Edited after payments were recorded
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Paid by {memberMap.get(expense.paidById)}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {expense.splits.map((s) => (
                        <span
                          key={s.id}
                          className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full"
                        >
                          {memberMap.get(s.memberId)}: {formatCurrency(s.amount)}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="font-mono text-sm font-medium text-slate-900 tabular-nums">
                      {formatCurrency(expense.amount)}
                    </span>
                    <Link
                      href={`/groups/${id}/expenses/${expense.id}/edit`}
                      className="text-slate-300 hover:text-slate-500 transition-colors"
                      title="Edit expense"
                    >
                      <Pencil size={14} />
                    </Link>
                    <ConfirmDeleteButton
                      action={deleteExpense.bind(null, id, expense.id)}
                      message="Delete this expense? It will no longer count toward balances, but it stays in the activity history."
                      pendingLabel="Deleting..."
                      className="text-slate-300 hover:text-red-400 transition-colors text-lg leading-none disabled:opacity-70 disabled:cursor-not-allowed"
                      title="Delete expense"
                    >
                      ×
                    </ConfirmDeleteButton>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Activity */}
      <section>
        <h2 className="font-semibold text-slate-900 mb-1">Activity</h2>
        <p className="text-sm text-slate-500 mb-3">
          Payments stay in history even if older expenses are edited later. If the balances
          show debt again, record another payment.
        </p>
        {activityEvents.length === 0 ? (
          <div className="text-center py-8 px-4 bg-slate-100/70 rounded-2xl">
            <p className="text-slate-500 text-sm">No activity yet</p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            {visibleActivityEvents.map((event) => (
              <div key={event.id} className="px-4 py-3 space-y-1">
                {event.type === "expense_created" && (
                  <>
                    <p className="text-sm font-medium text-slate-900">
                      Expense added: {event.expense.description}
                    </p>
                    <p className="text-sm text-slate-600">
                      {memberMap.get(event.expense.paidById)} paid{" "}
                      <span className="font-semibold">{formatCurrency(event.expense.amount)}</span>
                    </p>
                    <p className="text-xs text-slate-400">{formatDate(event.expense.date)}</p>
                  </>
                )}
                {event.type === "expense_edited" && (
                  <>
                    <p className="text-sm font-medium text-slate-900">Expense edited</p>
                    <p className="text-sm text-slate-700">{event.after.description}</p>
                    <p className="text-xs text-slate-500">
                      {formatCurrency(event.before.amount)} → {formatCurrency(event.after.amount)}
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatDate(event.after.date)}
                      {event.before.description !== event.after.description
                        ? ` · renamed from ${event.before.description}`
                        : ""}
                    </p>
                  </>
                )}
                {event.type === "expense_deleted" && (
                  <>
                    <p className="text-sm font-medium text-slate-900">Expense deleted</p>
                    <p className="text-sm text-slate-700">{event.description}</p>
                    <p className="text-xs text-slate-400">{formatDate(event.date)}</p>
                  </>
                )}
                {event.type === "settlement_recorded" && (
                  <>
                    <p className="text-sm font-medium text-slate-900">Payment recorded</p>
                    <p className="text-sm text-slate-600">
                      <span className="font-semibold">{memberMap.get(event.paidById)}</span>
                      <span className="text-slate-500"> paid </span>
                      <span className="font-semibold">{memberMap.get(event.paidToId)}</span>
                      <span className="font-semibold text-brand-600">
                        {" "}
                        {formatCurrency(event.amount)}
                      </span>
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatDate(event.date)}
                      {event.note ? ` · ${event.note}` : ""}
                    </p>
                  </>
                )}
                {event.type === "settlement_reversed" && (
                  <>
                    <p className="text-sm font-medium text-slate-900">Payment reversed</p>
                    <p className="text-sm text-slate-600">
                      <span className="font-semibold">{memberMap.get(event.paidById)}</span>
                      <span className="text-slate-500"> paid </span>
                      <span className="font-semibold">{memberMap.get(event.paidToId)}</span>
                      <span className="font-semibold text-amber-700">
                        {" "}
                        {formatCurrency(event.amount)}
                      </span>
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatDate(event.date)}
                      {event.note ? ` · ${event.note}` : ""}
                    </p>
                  </>
                )}
              </div>
            ))}
            </div>
            {hasMoreActivity && (
              <Link
                href={`/groups/${id}?activity=${nextActivityVisibleCount}`}
                className="inline-flex items-center gap-1 text-sm text-brand-600 font-medium hover:text-brand-700"
              >
                Load more activity
              </Link>
            )}
          </div>
        )}
      </section>

      {/* Members */}
      <section>
        <h2 className="font-semibold text-slate-900 mb-3">Members</h2>
        <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden">
          {groupMembers.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700">
              <MemberAvatar name={m.name} className="h-7 w-7 text-[11px]" />
              <span className="min-w-0 truncate">{m.name}</span>
            </div>
          ))}
          <form action={addMemberAction} className="flex gap-2 p-3">
            <input type="hidden" name="_submissionToken" value={addMemberSubmissionToken} />
            <input
              name="name"
              placeholder="Add a member…"
              className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
            />
            <PendingSubmitButton
              pendingLabel="Adding..."
              className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-3 py-2 rounded-lg text-sm font-medium transition-colors"
            >
              Add
            </PendingSubmitButton>
          </form>
        </div>
      </section>

      {canManageGroup && (
        <section>
          <h2 className="font-semibold text-slate-900 mb-3">App Access</h2>
          <AccessManagementStatus message={accessManagementStatus ?? null} />
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <h3 className="mb-2 text-sm font-medium text-slate-900">Group link</h3>
            <GroupShareLinkPanel groupId={id} sharePath={sharePath} />
            <div className="mt-4 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-medium text-slate-900">Invite by email</h3>
              <p className="mt-1 mb-3 text-sm text-slate-500">
                For one person. You can choose the name they join as.
              </p>
              <InviteUserForm groupId={id} choices={inviteMemberChoices} />
            </div>
            <div className="mt-4 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-medium text-slate-900">Accounts</h3>
              <div className="mt-3 space-y-3">
                {accountMemberLinkRows.map((account) => (
                  <div
                    key={account.accessId}
                    className="min-w-0 rounded-lg border border-slate-200 p-3"
                  >
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <p className="min-w-0 break-words text-sm font-medium text-slate-800">
                        {account.email}
                      </p>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {account.role === "owner" ? "Owner" : "Member"}
                      </span>
                    </div>
                    <MemberAccountLinkForm
                      groupId={id}
                      accessId={account.accessId}
                      memberId={account.memberId}
                      choices={account.choices}
                    />
                    {account.role === "member" ? (
                      <div className="mt-3">
                        <AccessManagementAction
                          kind="revoke"
                          groupId={id}
                          targetId={account.accessId}
                          email={account.email}
                          shareLinkOn={sharePath !== null}
                        />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
              {pendingInvitationRows.length > 0 ? (
                <div className="mt-5 border-t border-slate-100 pt-4">
                  <h3 className="text-sm font-medium text-slate-900">
                    Pending invitations
                  </h3>
                  <div className="mt-3 space-y-2">
                    {pendingInvitationRows.map((invitation) => (
                      <div
                        key={invitation.id}
                        className="min-w-0 rounded-lg border border-slate-200 p-3"
                      >
                        <p className="break-words text-sm font-medium text-slate-800">
                          {invitation.email}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          {`Joins as: ${invitation.memberName ?? "a new member using their name"}`}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          Expires{" "}
                          <time
                            dateTime={new Date(invitation.expiresAt).toISOString()}
                          >
                            {formatPendingInvitationExpiry(invitation.expiresAt)}
                          </time>
                        </p>
                        <div className="mt-3">
                          <AccessManagementAction
                            kind="cancel"
                            groupId={id}
                            targetId={invitation.id}
                            email={invitation.email}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </section>
      )}

      {/* Danger zone */}
      {canManageGroup && (
        <section className="pt-2">
          <DeleteGroupButton groupId={id} />
        </section>
      )}
    </div>
  );
}

function ExpenseDate({ date }: { date: string }) {
  const calendarDate = date.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? date;
  const parsed = new Date(`${calendarDate}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;

  return (
    <time
      dateTime={calendarDate}
      title={formatDate(calendarDate)}
      className="w-9 shrink-0 pt-0.5 text-center font-mono leading-tight text-slate-900"
    >
      <span className="block text-base font-medium tabular-nums">
        {parsed.toLocaleDateString("en-US", { day: "2-digit" })}
      </span>
      <span className="block text-[10px] uppercase tracking-wide text-slate-500">
        {parsed.toLocaleDateString("en-US", { month: "short" })}
      </span>
    </time>
  );
}

function parseActivityCountSearchParam(value: string | string[] | undefined): number | undefined {
  if (Array.isArray(value)) {
    return undefined;
  }

  if (value === undefined || !/^\d+$/.test(value)) {
    return undefined;
  }

  return Number.parseInt(value, 10);
}

function formatPendingInvitationExpiry(expiresAt: number): string {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(new Date(expiresAt));
}
