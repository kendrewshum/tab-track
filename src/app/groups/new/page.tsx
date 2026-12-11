import Link from "next/link";
import { requireUser } from "@/lib/server/session";
import { generateId } from "@/lib/utils";
import { NewGroupForm } from "./new-group-form";

export const dynamic = "force-dynamic";

export default async function NewGroupPage() {
  const user = await requireUser("/groups/new");
  const submissionToken = generateId();

  return (
    <div className="space-y-6">
      <div>
        <Link href="/" className="text-sm text-brand-600 hover:text-brand-700">
          ← Groups
        </Link>
        <h1 className="text-2xl font-bold text-slate-900 mt-1">New Group</h1>
        <p className="text-slate-500 text-sm mt-0.5">
          You&apos;re added automatically. Add friends now or invite them later.
        </p>
      </div>
      <NewGroupForm submissionToken={submissionToken} displayName={user.displayName ?? ""} />
    </div>
  );
}
