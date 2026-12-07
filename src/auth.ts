import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";

import { db } from "@/db";
import { createAuthAttemptStore } from "@/lib/server/auth-attempt-store";
import { createAuthRateLimiter } from "@/lib/server/auth-rate-limit";
import { getTrustedRequestSource } from "@/lib/server/auth-request-source";
import { authorizeCredentialsAttempt } from "@/lib/server/credentials-authorize";
import { verifyPassword } from "@/lib/password";
import { findUserByEmail, syncLegacyGroupAccessForAppUser } from "@/lib/server/users";

/**
 * Thrown from `authorize` when the attempt limit is hit, so the sign-in form
 * can say how long to wait instead of showing the mismatch message.
 */
export class SignInRateLimitedError extends CredentialsSignin {
  code = "rate_limited";

  constructor(readonly retryAfterSeconds: number | undefined) {
    super();
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.AUTH_SECRET,
  trustHost: true,
  session: {
    strategy: "jwt",
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const secret = process.env.AUTH_SECRET;
        if (!secret) {
          return null;
        }

        const result = await authorizeCredentialsAttempt(
          {
            credentials,
            source: await getTrustedRequestSource(),
          },
          {
            limiter: createAuthRateLimiter({
              store: createAuthAttemptStore(db),
              secret,
            }),
            findUserByEmail,
            verifyPassword,
            syncLegacyAccess: syncLegacyGroupAccessForAppUser,
          },
        );
        if (result.kind === "rate-limited") {
          throw new SignInRateLimitedError(result.retryAfterSeconds);
        }

        return result.kind === "authorized" ? result.user : null;
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.name = user.name;
        token.email = user.email;
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id =
          typeof token.id === "string"
            ? token.id
            : typeof token.sub === "string"
            ? token.sub
            : "";
        session.user.name =
          typeof token.name === "string" ? token.name : session.user.name ?? null;
        session.user.email =
          typeof token.email === "string" ? token.email : session.user.email ?? "";
      }

      return session;
    },
  },
});
