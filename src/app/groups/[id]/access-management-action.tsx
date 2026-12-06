"use client";

import * as React from "react";

import {
  cancelGroupInvitationAction,
  resetGroupShareLinkAction,
  revokeGroupAccessAction,
  turnOffGroupShareLinkAction,
  type AccessManagementFormState,
} from "@/app/auth-actions";

const initialState: AccessManagementFormState = {};

type AccessManagementActionProps =
  | {
      kind: "revoke";
      groupId: string;
      targetId: string;
      email: string;
      /** The group link is on, so they could rejoin with it. */
      shareLinkOn?: boolean;
    }
  | {
      kind: "cancel";
      groupId: string;
      targetId: string;
      email: string;
    }
  | {
      kind: "reset-link" | "turn-off-link";
      groupId: string;
    };

type Kind = AccessManagementActionProps["kind"];
type PropsFor<K extends Kind> = Extract<AccessManagementActionProps, { kind: K }>;

const kinds: {
  [K in Kind]: {
    action: typeof revokeGroupAccessAction;
    /** Hidden input that names the access or invitation being changed. */
    targetField?: string;
    triggerLabel: string;
    confirmLabel: string;
    keepLabel: string;
    pendingLabel: string;
    guidance: (props: PropsFor<K>) => string;
  };
} = {
  revoke: {
    action: revokeGroupAccessAction,
    targetField: "accessId",
    triggerLabel: "Remove access",
    confirmLabel: "Confirm remove",
    keepLabel: "Keep access",
    pendingLabel: "Removing...",
    guidance: ({ email, shareLinkOn }) =>
      `Remove app access for ${email}? Their name and history stay in the group.${
        shareLinkOn ? " They can rejoin with the group link until you reset it." : ""
      }`,
  },
  cancel: {
    action: cancelGroupInvitationAction,
    targetField: "invitationId",
    triggerLabel: "Cancel invitation",
    confirmLabel: "Confirm cancel",
    keepLabel: "Keep invitation",
    pendingLabel: "Cancelling...",
    guidance: ({ email }) =>
      `Cancel the invitation for ${email}? The current link will stop working.`,
  },
  "reset-link": {
    action: resetGroupShareLinkAction,
    triggerLabel: "Reset link",
    confirmLabel: "Confirm reset",
    keepLabel: "Keep link",
    pendingLabel: "Resetting...",
    guidance: () =>
      "Reset the group link? The current link stops working. People already in the group keep their access.",
  },
  "turn-off-link": {
    action: turnOffGroupShareLinkAction,
    triggerLabel: "Turn off",
    confirmLabel: "Confirm turn off",
    keepLabel: "Keep link",
    pendingLabel: "Turning off...",
    guidance: () =>
      "Turn off the group link? Nobody new can join with it. People already in the group keep their access.",
  },
};

export function AccessManagementAction(props: AccessManagementActionProps) {
  const { kind, groupId } = props;
  const [state, action, pending] = React.useActionState(
    kinds[kind].action.bind(null, groupId),
    initialState,
  );
  const [confirming, setConfirming] = React.useState(false);
  const [awaitingResult, setAwaitingResult] = React.useState(false);
  const triggerButtonRef = React.useRef<HTMLButtonElement>(null);
  const confirmButtonRef = React.useRef<HTMLButtonElement>(null);
  const submittedStateRef = React.useRef<AccessManagementFormState>(state);
  const restoreTriggerFocusRef = React.useRef(false);
  const wasConfirmingRef = React.useRef(false);
  const guidanceId = React.useId();
  const content = kinds[kind];
  const currentSubmissionComplete =
    awaitingResult && !pending && state !== submittedStateRef.current;

  React.useEffect(() => {
    if (confirming) {
      confirmButtonRef.current?.focus();
    } else if (
      wasConfirmingRef.current &&
      restoreTriggerFocusRef.current
    ) {
      triggerButtonRef.current?.focus();
      restoreTriggerFocusRef.current = false;
    }

    wasConfirmingRef.current = confirming;
  }, [confirming]);

  function openConfirmation() {
    setAwaitingResult(false);
    restoreTriggerFocusRef.current = false;
    setConfirming(true);
  }

  function markSubmissionStarted() {
    submittedStateRef.current = state;
    setAwaitingResult(true);
  }

  function keepAccessOrInvitation() {
    setAwaitingResult(false);
    restoreTriggerFocusRef.current = true;
    setConfirming(false);
  }

  const guidance = (content.guidance as (props: AccessManagementActionProps) => string)(
    props,
  );

  return (
    <div className="min-w-0">
      {confirming ? (
        <form
          action={action}
          onSubmit={markSubmissionStarted}
          className="min-w-0 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3"
        >
          {"targetId" in props && content.targetField ? (
            <input type="hidden" name={content.targetField} value={props.targetId} />
          ) : null}
          <p
            id={guidanceId}
            className="break-words text-sm text-slate-700"
          >
            {guidance}
          </p>
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button
              ref={confirmButtonRef}
              type="submit"
              disabled={pending}
              aria-describedby={guidanceId}
              className="min-h-11 w-full rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto"
            >
              {pending ? content.pendingLabel : content.confirmLabel}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={keepAccessOrInvitation}
              className="min-h-11 w-full rounded-lg bg-white px-4 py-2 text-sm font-medium text-slate-700 ring-1 ring-inset ring-slate-300 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto"
            >
              {content.keepLabel}
            </button>
          </div>
          {currentSubmissionComplete && state.error ? (
            <p className="break-words text-sm text-red-600" role="alert">
              {state.error}
            </p>
          ) : null}
        </form>
      ) : (
        <button
          ref={triggerButtonRef}
          type="button"
          disabled={pending}
          onClick={openConfirmation}
          className="min-h-11 w-full rounded-lg px-3 py-2 text-sm font-medium text-red-600 ring-1 ring-inset ring-red-200 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto"
        >
          {content.triggerLabel}
        </button>
      )}
    </div>
  );
}
