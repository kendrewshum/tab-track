"use client";

import * as React from "react";

import { createGroupShareLinkAction } from "@/app/auth-actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";

import { AccessManagementAction } from "./access-management-action";

const subscribeToNothing = () => () => {};

export function GroupShareLinkPanel({
  groupId,
  sharePath,
}: {
  groupId: string;
  sharePath: string | null;
}) {
  const inputId = React.useId();
  // Remount with key={sharePath} so a new link starts with a fresh copy status.
  const origin = React.useSyncExternalStore(
    subscribeToNothing,
    () => window.location.origin,
    () => null,
  );
  const shareUrl = sharePath && origin ? new URL(sharePath, origin).toString() : (sharePath ?? "");
  const [copyStatus, setCopyStatus] = React.useState<"idle" | "copied" | "manual">(
    "idle",
  );
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [createState, createAction] = React.useActionState(
    createGroupShareLinkAction.bind(null, groupId),
    {},
  );

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopyStatus("copied");
    } catch {
      inputRef.current?.focus();
      inputRef.current?.select();
      setCopyStatus("manual");
    }
  }

  if (!sharePath) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-slate-500">
          One link for everyone. Anyone who opens it can join this group.
        </p>
        <form action={createAction} className="space-y-2">
          <PendingSubmitButton
            pendingLabel="Creating..."
            className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700"
          >
            Create group link
          </PendingSubmitButton>
          {createState.error ? (
            <p className="text-sm text-red-600" role="alert">
              {createState.error}
            </p>
          ) : null}
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <label className="block space-y-1" htmlFor={inputId}>
        <span className="sr-only">Group link</span>
        <span className="block text-sm text-slate-500">
          Anyone with this link can join. Reset it to stop the old link working.
        </span>
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          ref={inputRef}
          id={inputId}
          readOnly
          value={shareUrl}
          onFocus={(event) => event.currentTarget.select()}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-700"
        />
        <button
          type="button"
          onClick={copyLink}
          className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700"
        >
          Copy link
        </button>
      </div>
      {copyStatus === "copied" ? (
        <p className="text-sm font-medium text-brand-700" role="status">
          Copied
        </p>
      ) : null}
      {copyStatus === "manual" ? (
        <p className="text-sm text-amber-800" role="alert">
          Copy the link from the box above.
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <AccessManagementAction kind="reset-link" groupId={groupId} />
        <AccessManagementAction kind="turn-off-link" groupId={groupId} />
      </div>
    </div>
  );
}
