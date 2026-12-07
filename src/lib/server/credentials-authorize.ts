import type {
  AuthRateLimitAttempt,
  AuthRateLimitReservation,
} from "@/lib/server/auth-rate-limit";

export const DUMMY_PASSWORD_HASH = `${"0".repeat(32)}:${"0".repeat(128)}`;

type CredentialsUser = {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
};

type CredentialsAuthorizeDependencies = {
  limiter: {
    reserve(attempt: AuthRateLimitAttempt): Promise<{
      allowed: boolean;
      reservation: AuthRateLimitReservation;
      retryAfterSeconds?: number;
    }>;
    succeed(reservation: AuthRateLimitReservation): Promise<void>;
  };
  findUserByEmail(email: string): Promise<CredentialsUser | null>;
  verifyPassword(password: string, storedHash: string): Promise<boolean>;
  syncLegacyAccess(user: { id: string; email: string }): Promise<void>;
};

type CredentialsAuthorizeInput = {
  credentials: Partial<Record<"email" | "password", unknown>>;
  source: string | null;
};

export type CredentialsAuthorizeResult =
  | { kind: "authorized"; user: { id: string; email: string; name: string } }
  /** Missing fields, unknown email or wrong password: deliberately one case. */
  | { kind: "invalid" }
  | { kind: "rate-limited"; retryAfterSeconds?: number };

export async function authorizeCredentialsAttempt(
  input: CredentialsAuthorizeInput,
  dependencies: CredentialsAuthorizeDependencies,
): Promise<CredentialsAuthorizeResult> {
  const email =
    typeof input.credentials.email === "string"
      ? input.credentials.email.trim().toLowerCase()
      : "";
  const password =
    typeof input.credentials.password === "string"
      ? input.credentials.password
      : "";
  const attempt: AuthRateLimitAttempt = {
    action: "login",
    identity: email,
    source: input.source,
  };

  const limit = await dependencies.limiter.reserve(attempt);
  if (!limit.allowed) {
    return { kind: "rate-limited", retryAfterSeconds: limit.retryAfterSeconds };
  }

  if (!email || !password) {
    return { kind: "invalid" };
  }

  const user = await dependencies.findUserByEmail(email);
  const passwordMatches = await dependencies.verifyPassword(
    password,
    user?.passwordHash ?? DUMMY_PASSWORD_HASH,
  );
  if (!user || !passwordMatches) {
    return { kind: "invalid" };
  }

  await dependencies.syncLegacyAccess({ id: user.id, email: user.email });
  await dependencies.limiter.succeed(limit.reservation);

  return {
    kind: "authorized",
    user: {
      id: user.id,
      email: user.email,
      name: user.displayName,
    },
  };
}
