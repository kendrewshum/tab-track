import type {
  AuthRateLimitAttempt,
  AuthRateLimitReservation,
} from "@/lib/server/auth-rate-limit";
import { rateLimitedMessage } from "@/lib/auth-messages";
import {
  validateSignupInput,
  validateSignupProfile,
} from "@/lib/signup";

export const SIGNUP_UNAVAILABLE_MESSAGE =
  "We could not create an account with those details. Check them or try again later.";

type SignupAccountInput = {
  email: string;
  displayName: string;
  password: string;
  inviteCode: string;
  expectedInviteCode: string | undefined;
  source: string | null;
};

type SignupAccountDependencies = {
  limiter: {
    reserve(attempt: AuthRateLimitAttempt): Promise<{
      allowed: boolean;
      reservation: AuthRateLimitReservation;
      retryAfterSeconds?: number;
    }>;
    succeed(reservation: AuthRateLimitReservation): Promise<void>;
  };
  findUserByEmail(email: string): Promise<unknown | null>;
  hashPassword(password: string): Promise<string>;
  createUser(input: {
    email: string;
    displayName: string;
    passwordHash: string;
  }): Promise<unknown>;
  authorizeAlternativeInvite?(normalizedEmail: string): Promise<boolean>;
  /**
   * Shown in place of the invite code error when the alternative invite is
   * not accepted and no invite code was entered.
   */
  alternativeInviteUnavailableMessage?: string;
};

type SignupAccountResult =
  | {
      success: true;
      data: {
        email: string;
        displayName: string;
        password: string;
      };
    }
  | {
      success: false;
      message: string;
    };

export async function createSignupAccountAttempt(
  input: SignupAccountInput,
  dependencies: SignupAccountDependencies,
): Promise<SignupAccountResult> {
  const attempt: AuthRateLimitAttempt = {
    action: "signup",
    identity: input.email.trim().toLowerCase(),
    source: input.source,
  };
  const limit = await dependencies.limiter.reserve(attempt);
  if (!limit.allowed) {
    return {
      success: false,
      message: rateLimitedMessage("sign-up", limit.retryAfterSeconds),
    };
  }

  const profileValidation = validateSignupProfile({
    email: input.email,
    displayName: input.displayName,
    password: input.password,
  });
  if (!profileValidation.success) {
    return { success: false, message: profileValidation.message };
  }

  let alternativeInviteAuthorized = false;
  if (dependencies.authorizeAlternativeInvite) {
    try {
      alternativeInviteAuthorized =
        await dependencies.authorizeAlternativeInvite(
          profileValidation.data.email,
        );
    } catch {
      alternativeInviteAuthorized = false;
    }
  }
  if (
    !alternativeInviteAuthorized &&
    dependencies.alternativeInviteUnavailableMessage &&
    !input.inviteCode.trim()
  ) {
    return { success: false, message: dependencies.alternativeInviteUnavailableMessage };
  }

  const validation = validateSignupInput(
    {
      email: input.email,
      displayName: input.displayName,
      password: input.password,
      inviteCode: input.inviteCode,
    },
    input.expectedInviteCode,
    { alternativeInviteAuthorized },
  );
  if (!validation.success) {
    return { success: false, message: validation.message };
  }

  try {
    const [existingUser, passwordHash] = await Promise.all([
      dependencies.findUserByEmail(validation.data.email),
      dependencies.hashPassword(validation.data.password),
    ]);
    if (existingUser) {
      return { success: false, message: SIGNUP_UNAVAILABLE_MESSAGE };
    }

    await dependencies.createUser({
      email: validation.data.email,
      displayName: validation.data.displayName,
      passwordHash,
    });
  } catch {
    return { success: false, message: SIGNUP_UNAVAILABLE_MESSAGE };
  }

  await dependencies.limiter.succeed(limit.reservation);
  return {
    success: true,
    data: {
      email: validation.data.email,
      displayName: validation.data.displayName,
      password: validation.data.password,
    },
  };
}
