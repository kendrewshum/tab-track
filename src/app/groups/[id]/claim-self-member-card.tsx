import { claimSelfMemberAction } from "@/app/actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { MemberAvatar } from "@/components/member-avatar";
import {
  NEW_SELF_MEMBER_VALUE,
  findUniqueNameMatch,
  toMemberName,
  type UnclaimedMember,
} from "@/lib/member-identity";

export function ClaimSelfMemberCard({
  groupId,
  displayName,
  unclaimedMembers,
  unavailable,
}: {
  groupId: string;
  displayName: string | null;
  unclaimedMembers: UnclaimedMember[];
  unavailable: boolean;
}) {
  const suggested = findUniqueNameMatch(displayName, unclaimedMembers);
  const defaultChoice = suggested?.id ?? (unclaimedMembers.length === 0 ? NEW_SELF_MEMBER_VALUE : "");
  const newMemberName = toMemberName(displayName);

  return (
    <section
      aria-labelledby="claim-self-member-heading"
      className="rounded-2xl border border-brand-200 bg-brand-50 p-4"
    >
      <h2 id="claim-self-member-heading" className="font-semibold text-slate-900">
        Which one is you?
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Pick your name so balances show what you owe and are owed.
      </p>
      {unavailable ? (
        <p className="mt-2 text-sm text-red-600" role="alert">
          Someone else just picked that name. Choose another.
        </p>
      ) : null}
      <form action={claimSelfMemberAction.bind(null, groupId)} className="mt-3 space-y-3">
        <fieldset className="space-y-2">
          <legend className="sr-only">Your member</legend>
          {unclaimedMembers.map((member) => (
            <label
              key={member.id}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 has-[:checked]:border-brand-500 has-[:checked]:ring-1 has-[:checked]:ring-brand-500"
            >
              <input
                type="radio"
                name="memberId"
                value={member.id}
                defaultChecked={member.id === defaultChoice}
                required
                className="accent-brand-600"
              />
              <MemberAvatar name={member.name} className="h-7 w-7 text-[11px]" />
              <span className="min-w-0 truncate">{member.name}</span>
            </label>
          ))}
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 has-[:checked]:border-brand-500 has-[:checked]:ring-1 has-[:checked]:ring-brand-500">
            <input
              type="radio"
              name="memberId"
              value={NEW_SELF_MEMBER_VALUE}
              defaultChecked={defaultChoice === NEW_SELF_MEMBER_VALUE}
              required
              className="accent-brand-600"
            />
            <span className="min-w-0">
              I&apos;m not listed. Add me as <span className="font-medium">{newMemberName}</span>
            </span>
          </label>
        </fieldset>
        <PendingSubmitButton
          pendingLabel="Saving..."
          className="w-full rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 sm:w-auto sm:px-5"
        >
          That&apos;s me
        </PendingSubmitButton>
      </form>
    </section>
  );
}
