"use server";

import { AuthError, CredentialsSignin } from "next-auth";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { SignInRateLimitedError, signIn, signOut } from "@/auth";
import { db } from "@/db";
import { getAuthConfigError, isAuthSecretConfigured } from "@/lib/auth-config";
import {
  LOGIN_FAILED_MESSAGE,
  LOGIN_MISMATCH_MESSAGE,
  rateLimitedMessage,
} from "@/lib/auth-messages";
import {
  parseGroupAccessTarget,
  parseGroupInvitationTarget,
} from "@/lib/group-access-management-form";
import { isGroupShareLinkToken } from "@/lib/group-share-link-token";
import { parseMemberAccountLinkForm } from "@/lib/member-account-link-form";
import { hashPassword } from "@/lib/password";
import { safeNextPath } from "@/lib/safe-next-path";
import { createAuthAttemptStore } from "@/lib/server/auth-attempt-store";
import { createAuthRateLimiter } from "@/lib/server/auth-rate-limit";
import { getTrustedRequestSource } from "@/lib/server/auth-request-source";
import { GROUP_INVITATION_COOKIE_NAME } from "@/lib/server/group-invitation-cookie";
import {
  createGroupShareLink,
  resetGroupShareLink,
  turnOffGroupShareLink,
} from "@/lib/server/group-share-links";
import {
  cancelGroupInvitation,
  createGroupAccessManagementStore,
  revokeGroupAccess,
} from "@/lib/server/group-access-management";
import {
  createMemberAccountLinkStore,
  setAccountMemberLink,
} from "@/lib/server/member-account-links";
import { isSignupAuthorizedForPendingJoin } from "@/lib/server/pending-group-join";
import { requireGroupOwner } from "@/lib/server/session";
import { createSignupAccountAttempt } from "@/lib/server/signup-account";
import { createUser, findUserByEmail } from "@/lib/server/users";

export type AuthFormState = {
  error?: string;
};

export type MemberAccountLinkFormState = {
  error?: string;
  success?: string;
};

export type AccessManagementFormState = {
  error?: string;
  success?: string;
};

const INVITATION_CLAIM_CONTINUE_PATH = "/invite/continue";
const INVITATION_TIMED_OUT_MESSAGE =
  "Your invitation timed out. Open the link again to continue.";
const GROUP_LINK_UNAVAILABLE_MESSAGE =
  "This group link no longer works. Ask the group owner for a new one.";

export async function loginAction(
  _previousState: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  if (!isAuthSecretConfigured({ AUTH_SECRET: process.env.AUTH_SECRET })) {
    return { error: "Authentication is not configured yet. Add AUTH_SECRET in Vercel." };
  }

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return { error: "Enter your email and password." };
  }

  const hasGroupInvitation = Boolean(
    (await cookies()).get(GROUP_INVITATION_COOKIE_NAME)?.value,
  );

  try {
    await signIn("credentials", {
      email,
      password,
      redirectTo: hasGroupInvitation
        ? INVITATION_CLAIM_CONTINUE_PATH
        : safeNextPath(formData.get("next")),
    });
  } catch (error) {
    if (error instanceof SignInRateLimitedError) {
      return { error: rateLimitedMessage("sign-in", error.retryAfterSeconds) };
    }
    // Only a credentials rejection means a wrong email or password. NextAuth
    // wraps anything else thrown during sign-in, such as a database outage,
    // in another AuthError.
    if (error instanceof CredentialsSignin) {
      return { error: LOGIN_MISMATCH_MESSAGE };
    }
    if (error instanceof AuthError) {
      return { error: LOGIN_FAILED_MESSAGE };
    }

    throw error;
  }

  return {};
}

export async function signupAction(
  _previousState: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    return { error: "Authentication is not configured yet. Add AUTH_SECRET in Vercel." };
  }

  const cookieStore = await cookies();
  const storedInvitationToken = cookieStore.get(
    GROUP_INVITATION_COOKIE_NAME,
  )?.value;
  const useAppInviteCode =
    formData.get("_signupIntent") === "app-invite-code";
  const invitationToken = useAppInviteCode
    ? undefined
    : storedInvitationToken;
  // The form was shown for an invitation, but its cookie has since expired.
  if (formData.get("_groupInvitation") === "1" && !useAppInviteCode && !invitationToken) {
    return { error: INVITATION_TIMED_OUT_MESSAGE };
  }
  if (!invitationToken) {
    const configError = getAuthConfigError({
      AUTH_SECRET: secret,
      APP_INVITE_CODE: process.env.APP_INVITE_CODE,
    });
    if (configError) {
      return { error: configError };
    }
  }

  const result = await createSignupAccountAttempt(
    {
      email: String(formData.get("email") ?? ""),
      displayName: String(formData.get("displayName") ?? ""),
      password: String(formData.get("password") ?? ""),
      inviteCode: String(formData.get("inviteCode") ?? ""),
      expectedInviteCode: process.env.APP_INVITE_CODE,
      source: await getTrustedRequestSource(),
    },
    {
      limiter: createAuthRateLimiter({
        store: createAuthAttemptStore(db),
        secret,
      }),
      findUserByEmail,
      hashPassword,
      createUser,
      ...(invitationToken
        ? {
            authorizeAlternativeInvite: (normalizedEmail: string) =>
              isSignupAuthorizedForPendingJoin(db, {
                rawToken: invitationToken,
                secret,
                email: normalizedEmail,
                now: Date.now(),
              }),
            ...(isGroupShareLinkToken(invitationToken)
              ? { alternativeInviteUnavailableMessage: GROUP_LINK_UNAVAILABLE_MESSAGE }
              : {}),
          }
        : {}),
    },
  );

  if (!result.success) {
    return { error: result.message };
  }

  if (useAppInviteCode && storedInvitationToken) {
    cookieStore.delete(GROUP_INVITATION_COOKIE_NAME);
  }

  try {
    await signIn("credentials", {
      email: result.data.email,
      password: result.data.password,
      redirectTo: invitationToken
        ? INVITATION_CLAIM_CONTINUE_PATH
        : safeNextPath(formData.get("next")),
    });
  } catch (error) {
    if (error instanceof SignInRateLimitedError) {
      return {
        error: `Your account was created. ${rateLimitedMessage("sign-in", error.retryAfterSeconds)}`,
      };
    }
    if (error instanceof AuthError) {
      return { error: "Your account was created, but we could not sign you in." };
    }

    throw error;
  }

  return {};
}

export async function logoutAction() {
  await signOut({ redirectTo: "/login" });
}

export async function setMemberAccountLinkAction(
  groupId: string,
  _previousState: MemberAccountLinkFormState,
  formData: FormData
): Promise<MemberAccountLinkFormState> {
  await requireGroupOwner(groupId);

  const parsed = parseMemberAccountLinkForm(formData);
  if (!parsed.success) {
    return { error: "Choose a valid name." };
  }

  const result = await setAccountMemberLink(createMemberAccountLinkStore(db), {
    groupId,
    ...parsed.data,
  });

  if (!result.success) {
    if (result.reason === "member-claimed") {
      return {
        error: "That name is already taken by another account.",
      };
    }

    return { error: "We could not update that account link." };
  }

  revalidatePath(`/groups/${groupId}`);
  return { success: "Name updated." };
}

export async function revokeGroupAccessAction(
  groupId: string,
  _previousState: AccessManagementFormState,
  formData: FormData,
): Promise<AccessManagementFormState> {
  await requireGroupOwner(groupId);

  const parsed = parseGroupAccessTarget(formData);
  if (!parsed.success) {
    return { error: "We could not remove that access." };
  }

  let result: Awaited<ReturnType<typeof revokeGroupAccess>>;
  try {
    result = await revokeGroupAccess(createGroupAccessManagementStore(db), {
      groupId,
      accessId: parsed.data.accessId,
    });
  } catch {
    return { error: "We could not remove that access. Try again." };
  }

  if (result.kind === "owner-protected") {
    return { error: "The group owner cannot be removed." };
  }

  revalidatePath("/");
  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}?accessManagement=access-removed`);
}

export async function cancelGroupInvitationAction(
  groupId: string,
  _previousState: AccessManagementFormState,
  formData: FormData,
): Promise<AccessManagementFormState> {
  const { user } = await requireGroupOwner(groupId);

  const parsed = parseGroupInvitationTarget(formData);
  if (!parsed.success) {
    return { error: "We could not cancel that invitation." };
  }

  try {
    await cancelGroupInvitation(createGroupAccessManagementStore(db), {
      groupId,
      invitationId: parsed.data.invitationId,
      cancelledByUserId: user.id,
      now: Date.now(),
    });
  } catch {
    return { error: "We could not cancel that invitation. Try again." };
  }

  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}?accessManagement=invitation-cancelled`);
}

export async function createGroupShareLinkAction(
  groupId: string,
): Promise<AccessManagementFormState> {
  const { user } = await requireGroupOwner(groupId);
  return updateGroupShareLink(groupId, "link-created", "create", () =>
    createGroupShareLink(db, { groupId, userId: user.id, now: Date.now() }),
  );
}

export async function resetGroupShareLinkAction(
  groupId: string,
): Promise<AccessManagementFormState> {
  const { user } = await requireGroupOwner(groupId);
  return updateGroupShareLink(groupId, "link-reset", "reset", () =>
    resetGroupShareLink(db, { groupId, userId: user.id, now: Date.now() }),
  );
}

export async function turnOffGroupShareLinkAction(
  groupId: string,
): Promise<AccessManagementFormState> {
  await requireGroupOwner(groupId);
  return updateGroupShareLink(groupId, "link-off", "turn off", () =>
    turnOffGroupShareLink(db, groupId),
  );
}

async function updateGroupShareLink(
  groupId: string,
  status: "link-created" | "link-reset" | "link-off",
  verb: string,
  update: () => Promise<void>,
): Promise<AccessManagementFormState> {
  try {
    await update();
  } catch {
    return { error: `We could not ${verb} the group link. Try again.` };
  }

  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}?accessManagement=${status}`);
}
