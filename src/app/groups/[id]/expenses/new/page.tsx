import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

import { db } from "@/db";
import { groups, members } from "@/db/schema";
import { memberInsertionOrder } from "@/db/member-order";
import { requireGroupAccess } from "@/lib/server/session";
import { generateId } from "@/lib/utils";
import { ExpenseForm } from "./expense-form";

export default async function NewExpensePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { user } = await requireGroupAccess(id);

  const group = await db.query.groups.findFirst({ where: eq(groups.id, id) });
  if (!group) notFound();

  const groupMembers = await db.select().from(members).where(eq(members.groupId, id)).orderBy(memberInsertionOrder);
  if (groupMembers.length === 0) notFound();
  const submissionToken = generateId();

  return (
    <div className="space-y-6">
      <div>
        <a href={`/groups/${id}`} className="text-sm text-brand-600 hover:text-brand-700">
          ← {group.name}
        </a>
        <h1 className="text-2xl font-bold text-slate-900 mt-1">Add Expense</h1>
      </div>
      <ExpenseForm
        groupId={id}
        members={groupMembers}
        submissionToken={submissionToken}
        defaultPaidById={groupMembers.find((member) => member.userId === user.id)?.id ?? null}
      />
    </div>
  );
}
