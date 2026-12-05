"use client";

import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";

import { createGroup } from "@/app/actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";

export function NewGroupForm({
  submissionToken: initialSubmissionToken,
  displayName,
}: {
  submissionToken: string;
  displayName: string;
}) {
  const [memberInputs, setMemberInputs] = useState([""]);
  const [submissionToken, setSubmissionToken] = useState(initialSubmissionToken);

  useEffect(() => {
    const rotateToken = () => setSubmissionToken(crypto.randomUUID());

    const refreshToken = (event: PageTransitionEvent) => {
      if (event.persisted) {
        rotateToken();
      }
    };

    window.addEventListener("pageshow", refreshToken);

    return () => {
      window.removeEventListener("pageshow", refreshToken);
    };
  }, []);

  const addMember = () => setMemberInputs((p) => [...p, ""]);
  const removeMember = (i: number) =>
    setMemberInputs((p) => p.filter((_, idx) => idx !== i));
  const updateMember = (i: number, val: string) =>
    setMemberInputs((p) => p.map((v, idx) => (idx === i ? val : v)));

  return (
    <form action={createGroup} className="space-y-5">
      <input type="hidden" name="_submissionToken" value={submissionToken} />
      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1.5">
          Group Name
        </label>
        <input
          name="name"
          required
          placeholder="e.g. Tokyo Trip, Apartment"
          className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
        />
      </div>

      <div>
        <label
          htmlFor="new-group-self-name"
          className="flex items-center gap-2 text-sm font-medium text-slate-700 mb-1.5"
        >
          Your name in this group
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
            you
          </span>
        </label>
        <input
          id="new-group-self-name"
          name="selfName"
          required
          defaultValue={displayName}
          placeholder="Your name"
          autoComplete="nickname"
          className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
        />
      </div>

      <fieldset>
        <legend className="block text-sm font-medium text-slate-700 mb-1">
          Who else? <span className="font-normal text-slate-500">(optional)</span>
        </legend>
        <p className="text-xs text-slate-500 mb-2">
          Add names for anyone without an account. Friends with an account can be invited by
          email from the group page, and they&apos;ll join under their own name.
        </p>
        <div className="space-y-2">
          {memberInputs.map((val, i) => (
            <div key={i} className="flex gap-2">
              <input
                name="members"
                value={val}
                onChange={(e) => updateMember(i, e.target.value)}
                placeholder={`Friend ${i + 1}`}
                aria-label={`Friend ${i + 1}`}
                className="flex-1 border border-slate-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
              />
              {memberInputs.length > 1 ? (
                <button
                  type="button"
                  onClick={() => removeMember(i)}
                  aria-label={`Remove friend ${i + 1}`}
                  className="p-2.5 text-slate-400 hover:text-red-500 border border-slate-300 rounded-lg hover:border-red-300 transition-colors"
                >
                  <X size={16} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={addMember}
          className="mt-2 flex items-center gap-1.5 text-sm text-brand-600 font-medium hover:text-brand-700"
        >
          <Plus size={15} />
          Add another person
        </button>
      </fieldset>

      <PendingSubmitButton
        pendingLabel="Creating..."
        className="w-full bg-brand-600 text-white py-3 rounded-xl font-semibold hover:bg-brand-700 transition-colors"
      >
        Create Group
      </PendingSubmitButton>
    </form>
  );
}
