"use server";

import { AuthError } from "next-auth";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { signIn, signOut } from "@/auth";
import { db } from "@/db";
import { getAuthConfigError, isAuthSecretConfigured } from "@/lib/auth-config";
import {
  parseGroupAccessTarget,
  parseGroupInvitationTarget,
} from "@/lib/group-access-management-form";
import { parseGroupInvitationForm } from "@/lib/group-invitation-form";
import { generateGroupInvitationToken } from "@/lib/group-invitation-token";
import { isGroupShareLinkToken } from "@/lib/group-share-link-token";
import { parseMemberAccountLinkForm } from "@/lib/member-account-link-form";
import { hashPassword } from "@/lib/password";
import { createAuthAttemptStore } from "@/lib/server/auth-attempt-store";
import { createAuthRateLimiter } from "@/lib/server/auth-rate-limit";
import { getTrustedRequestSource } from "@/lib/server/auth-request-source";
import { GROUP_INVITATION_COOKIE_NAME } from "@/lib/server/group-invitation-cookie";
import {
  createGroupInvitationClaimStore,
  isInvitationAuthorizedForSignup,
} from "@/lib/server/group-invitation-claims";
import {
  isGroupShareLinkActive,
  resetGroupShareLink,
  turnOffGroupShareLink,
} from "@/lib/server/group-share-links";
import {
  createGroupSharingStore,
  shareGroup,
} from "@/lib/server/group-sharing";
import {
  cancelGroupInvitation,
  createGroupAccessManagementStore,
  revokeGroupAccess,
} from "@/lib/server/group-access-management";
import {
  createMemberAccountLinkStore,
  setAccountMemberLink,
} from "@/lib/server/member-account-links";
import { requireGroupOwner } from "@/lib/server/session";
import { createSignupAccountAttempt } from "@/lib/server/signup-account";
import { createUser, findUserByEmail } from "@/lib/server/users";
import { generateId } from "@/lib/utils";

export type AuthFormState = {
  error?: string;
};

export type InviteFormState = {
  error?: string;
  success?: string;
  invitationPath?: string;
};

export type MemberAccountLinkFormState = {
  error?: string;
  success?: string;
};

export type AccessManagementFormState = {
  error?: string;
  success?: string;
};

const LOGIN_UNAVAILABLE_MESSAGE =
  "That email and password do not match, or too many attempts were made. Try again later.";
const INVITATION_CLAIM_CONTINUE_PATH = "/invite/continue";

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
        : "/",
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return { error: LOGIN_UNAVAILABLE_MESSAGE };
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
            // A group share link lets anyone holding it sign up; an email
            // invitation only lets the invited address sign up.
            authorizeAlternativeInvite: (normalizedEmail: string) =>
              isGroupShareLinkToken(invitationToken)
                ? isGroupShareLinkActive(db, {
                    rawToken: invitationToken,
                    secret,
                  })
                : isInvitationAuthorizedForSignup(
                    createGroupInvitationClaimStore(db),
                    {
                      rawToken: invitationToken,
                      secret,
                      email: normalizedEmail,
                      now: Date.now(),
                    },
                  ),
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
        : "/",
    });
  } catch (error) {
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

export async function inviteUserToGroupAction(
  groupId: string,
  _previousState: InviteFormState,
  formData: FormData
): Promise<InviteFormState> {
  await requireGroupOwner(groupId);

  const parsed = parseGroupInvitationForm(formData);
  if (!parsed.success) {
    return { error: "Enter a valid email address." };
  }

  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    return { error: "Authentication is not configured yet. Add AUTH_SECRET in Vercel." };
  }

  const result = await shareGroup(createGroupSharingStore(db), {
    groupId,
    ...parsed.data,
    secret,
    now: Date.now(),
    generateId,
    generateToken: generateGroupInvitationToken,
  });

  if (result.kind === "invalid-member") {
    return { error: "Choose a valid name." };
  }

  if (result.kind === "already-shared") {
    return { error: "That user already has access to this group." };
  }

  revalidatePath("/");
  revalidatePath(`/groups/${groupId}`);

  if (result.kind === "invitation-created") {
    return {
      success: `Invitation created for ${result.email}.`,
      invitationPath: result.invitationPath,
    };
  }

  return {
    success: result.memberName
      ? `Shared with ${result.email}. They joined as ${result.memberName}.`
      : `Shared with ${result.email}.`,
  };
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

export async function createGroupShareLinkAction(groupId: string): Promise<void> {
  const { user } = await requireGroupOwner(groupId);
  await resetGroupShareLink(db, { groupId, userId: user.id, now: Date.now() });

  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}?accessManagement=link-created`);
}

export async function resetGroupShareLinkAction(
  groupId: string,
): Promise<AccessManagementFormState> {
  const { user } = await requireGroupOwner(groupId);

  try {
    await resetGroupShareLink(db, { groupId, userId: user.id, now: Date.now() });
  } catch {
    return { error: "We could not reset the group link. Try again." };
  }

  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}?accessManagement=link-reset`);
}

export async function turnOffGroupShareLinkAction(
  groupId: string,
): Promise<AccessManagementFormState> {
  await requireGroupOwner(groupId);

  try {
    await turnOffGroupShareLink(db, groupId);
  } catch {
    return { error: "We could not turn off the group link. Try again." };
  }

  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}?accessManagement=link-off`);
}
