import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as React from "react";
import { AuthError, CredentialsSignin } from "next-auth";

const authErrors = vi.hoisted(() => {
  class AuthError extends Error {}
  class CredentialsSignin extends AuthError {}
  return { AuthError, CredentialsSignin };
});

const mocks = vi.hoisted(() => ({
  // Like the real one in src/auth.ts, a rate limit is a CredentialsSignin.
  SignInRateLimitedError: class SignInRateLimitedError extends authErrors.CredentialsSignin {
    constructor(readonly retryAfterSeconds: number | undefined) {
      super();
    }
  },
  cookies: vi.fn(),
  createAuthAttemptStore: vi.fn(),
  createAuthRateLimiter: vi.fn(),
  createGroupInvitationClaimStore: vi.fn(),
  createUser: vi.fn(),
  findUserByEmail: vi.fn(),
  getCurrentUser: vi.fn(),
  getTrustedRequestSource: vi.fn(),
  hashPassword: vi.fn(),
  isGroupShareLinkActive: vi.fn(),
  isInvitationAuthorizedForSignup: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
  requireGroupOwner: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  useActionState: vi.fn(),
  useEffect: vi.fn(),
  useId: vi.fn(),
  useState: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const original = await importOriginal<typeof import("react")>();
  return {
    ...original,
    useActionState: mocks.useActionState,
    useEffect: mocks.useEffect,
    useId: mocks.useId,
    useState: mocks.useState,
  };
});
vi.mock("next-auth", () => ({
  AuthError: authErrors.AuthError,
  CredentialsSignin: authErrors.CredentialsSignin,
}));
vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));
vi.mock("next/headers", () => ({
  cookies: mocks.cookies,
}));
vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));
vi.mock("@/auth", () => ({
  SignInRateLimitedError: mocks.SignInRateLimitedError,
  signIn: mocks.signIn,
  signOut: mocks.signOut,
}));
vi.mock("@/db", () => ({
  db: { mocked: "db" },
}));
vi.mock("@/lib/password", () => ({
  hashPassword: mocks.hashPassword,
}));
vi.mock("@/lib/server/group-share-links", () => ({
  isGroupShareLinkActive: mocks.isGroupShareLinkActive,
}));
vi.mock("@/lib/server/auth-attempt-store", () => ({
  createAuthAttemptStore: mocks.createAuthAttemptStore,
}));
vi.mock("@/lib/server/auth-rate-limit", () => ({
  createAuthRateLimiter: mocks.createAuthRateLimiter,
}));
vi.mock("@/lib/server/auth-request-source", () => ({
  getTrustedRequestSource: mocks.getTrustedRequestSource,
}));
vi.mock("@/lib/server/group-invitation-claims", () => ({
  createGroupInvitationClaimStore: mocks.createGroupInvitationClaimStore,
  isInvitationAuthorizedForSignup: mocks.isInvitationAuthorizedForSignup,
}));
vi.mock("@/lib/server/session", () => ({
  getCurrentUser: mocks.getCurrentUser,
  requireGroupOwner: mocks.requireGroupOwner,
}));
vi.mock("@/lib/server/users", () => ({
  createUser: mocks.createUser,
  findUserByEmail: mocks.findUserByEmail,
}));

import {
  loginAction,
  signupAction,
} from "@/app/auth-actions";
import ContinueInvitationPage from "@/app/invite/continue/page";
import { LoginForm } from "@/app/login/login-form";
import LoginPage from "@/app/login/page";
import { SignupForm } from "@/app/signup/signup-form";
import SignupPage from "@/app/signup/page";
import { GROUP_INVITATION_COOKIE_NAME } from "@/lib/server/group-invitation-cookie";

type ElementLike = {
  type?: unknown;
  props: Record<string, unknown> & { children?: unknown };
};

function pageProps(next?: string | string[]) {
  return { searchParams: Promise.resolve(next === undefined ? {} : { next }) };
}

function collectElements(node: unknown): ElementLike[] {
  if (Array.isArray(node)) {
    return node.flatMap(collectElements);
  }
  if (
    typeof node !== "object" ||
    node === null ||
    !("props" in node) ||
    typeof node.props !== "object" ||
    node.props === null
  ) {
    return [];
  }

  const element = node as ElementLike;
  return [element, ...collectElements(element.props.children)];
}

function textContent(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(textContent).join("");
  }
  if (
    typeof node === "object" &&
    node !== null &&
    "props" in node &&
    typeof node.props === "object" &&
    node.props !== null &&
    "children" in node.props
  ) {
    return textContent(node.props.children);
  }
  return "";
}

function credentialsForm(
  email = "friend@example.com",
  password = "password123",
) {
  const formData = new FormData();
  formData.set("email", email);
  formData.set("password", password);
  return formData;
}

function withNext(formData: FormData, next: string) {
  formData.set("next", next);
  return formData;
}

function signupForm(inviteCode = "", intent?: string) {
  const formData = credentialsForm();
  formData.set("displayName", "Friend");
  formData.set("inviteCode", inviteCode);
  if (intent !== undefined) {
    formData.set("_signupIntent", intent);
  }
  return formData;
}

function requestCookieStore(rawToken?: string) {
  return {
    get: vi.fn((name: string) =>
      name === GROUP_INVITATION_COOKIE_NAME && rawToken
        ? { value: rawToken }
        : undefined,
    ),
    delete: vi.fn(),
  };
}

describe("invitation-aware authentication actions", () => {
  const rawToken = "raw-cookie-invitation-token";
  const reservation = { buckets: [] };
  let cookieStore: ReturnType<typeof requestCookieStore>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("AUTH_SECRET", "test-auth-secret");
    vi.stubEnv("APP_INVITE_CODE", "app-invite");
    vi.spyOn(Date, "now").mockReturnValue(1_725_000_000_000);

    cookieStore = requestCookieStore();
    mocks.cookies.mockResolvedValue(cookieStore);
    mocks.createAuthAttemptStore.mockReturnValue("attempt-store");
    mocks.createAuthRateLimiter.mockReturnValue({
      reserve: vi.fn().mockResolvedValue({
        allowed: true,
        reservation,
      }),
      succeed: vi.fn().mockResolvedValue(undefined),
    });
    mocks.createGroupInvitationClaimStore.mockReturnValue("claim-store");
    mocks.createUser.mockResolvedValue(undefined);
    mocks.findUserByEmail.mockResolvedValue(null);
    mocks.getTrustedRequestSource.mockResolvedValue("203.0.113.10");
    mocks.hashPassword.mockResolvedValue("password-hash");
    mocks.isInvitationAuthorizedForSignup.mockResolvedValue(false);
    mocks.signIn.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.mocked(Date.now).mockRestore();
  });

  test("redirects a successful invited login through a browser-loadable claim continuation without forwarding the token", async () => {
    cookieStore = requestCookieStore(rawToken);
    mocks.cookies.mockResolvedValue(cookieStore);
    const formData = credentialsForm();

    await expect(loginAction({}, formData)).resolves.toEqual({});

    expect(cookieStore.get).toHaveBeenCalledWith(
      GROUP_INVITATION_COOKIE_NAME,
    );
    expect(mocks.signIn).toHaveBeenCalledWith("credentials", {
      email: "friend@example.com",
      password: "password123",
      redirectTo: "/invite/continue",
    });
    expect(JSON.stringify(mocks.signIn.mock.calls)).not.toContain(rawToken);
    expect([...formData.values()]).not.toContain(rawToken);
  });

  test("keeps the ordinary login redirect when no invitation cookie exists", async () => {
    await expect(
      loginAction({}, credentialsForm()),
    ).resolves.toEqual({});

    expect(mocks.signIn).toHaveBeenCalledWith(
      "credentials",
      expect.objectContaining({ redirectTo: "/" }),
    );
  });

  test.each([
    ["login", () => loginAction({}, withNext(credentialsForm(), "/groups/g1/settle"))],
    ["signup", () => signupAction({}, withNext(signupForm("test-invite"), "/groups/g1/settle"))],
  ])("%s returns to the page that asked for sign-in", async (_label, submit) => {
    vi.stubEnv("APP_INVITE_CODE", "test-invite");
    await expect(submit()).resolves.toEqual({});

    expect(mocks.signIn).toHaveBeenCalledWith(
      "credentials",
      expect.objectContaining({ redirectTo: "/groups/g1/settle" }),
    );
  });

  test.each(["https://evil.example", "//evil.example", "/\\evil.example"])(
    "ignores the unsafe return path %s",
    async (next) => {
      await expect(
        loginAction({}, withNext(credentialsForm(), next)),
      ).resolves.toEqual({});

      expect(mocks.signIn).toHaveBeenCalledWith(
        "credentials",
        expect.objectContaining({ redirectTo: "/" }),
      );
    },
  );

  test("sends an invited login to claim the invitation before the return path", async () => {
    mocks.cookies.mockResolvedValue(requestCookieStore(rawToken));

    await loginAction({}, withNext(credentialsForm(), "/groups/g1"));

    expect(mocks.signIn).toHaveBeenCalledWith(
      "credentials",
      expect.objectContaining({ redirectTo: "/invite/continue" }),
    );
  });

  test("keeps missing authentication configuration sanitized", async () => {
    vi.stubEnv("AUTH_SECRET", "");
    await expect(
      loginAction({}, credentialsForm()),
    ).resolves.toEqual({
      error: "Authentication is not configured yet. Add AUTH_SECRET in Vercel.",
    });
    expect(mocks.cookies).not.toHaveBeenCalled();
  });

  test("keeps malformed login credentials sanitized", async () => {
    await expect(
      loginAction({}, credentialsForm("", "")),
    ).resolves.toEqual({
      error: "Enter your email and password.",
    });
    expect(mocks.cookies).not.toHaveBeenCalled();
  });

  test("tells a rejected login that the email and password don't match", async () => {
    cookieStore = requestCookieStore(rawToken);
    mocks.cookies.mockResolvedValue(cookieStore);
    mocks.signIn.mockRejectedValue(new CredentialsSignin());
    await expect(
      loginAction({}, credentialsForm()),
    ).resolves.toEqual({
      error: "That email and password don't match. Check them and try again.",
    });
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });

  test("does not blame the password when sign-in fails for another reason", async () => {
    // NextAuth wraps errors thrown inside authorize, such as a database
    // outage, in a non-credentials AuthError.
    mocks.signIn.mockRejectedValue(new AuthError());
    await expect(
      loginAction({}, credentialsForm()),
    ).resolves.toEqual({
      error: "We couldn't sign you in right now. Try again in a moment.",
    });
  });

  test("tells a rate-limited login how long to wait", async () => {
    mocks.signIn.mockRejectedValue(new mocks.SignInRateLimitedError(600));
    await expect(
      loginAction({}, credentialsForm()),
    ).resolves.toEqual({
      error: "Too many sign-in attempts. Try again in about 10 minutes.",
    });
  });

  test("creates an account with a matching group invitation when the app code is unset", async () => {
    vi.stubEnv("APP_INVITE_CODE", "");
    cookieStore = requestCookieStore(rawToken);
    mocks.cookies.mockResolvedValue(cookieStore);
    mocks.isInvitationAuthorizedForSignup.mockResolvedValue(true);

    await expect(signupAction({}, signupForm())).resolves.toEqual({});

    expect(mocks.isInvitationAuthorizedForSignup).toHaveBeenCalledWith(
      "claim-store",
      {
        rawToken,
        secret: "test-auth-secret",
        email: "friend@example.com",
        now: 1_725_000_000_000,
      },
    );
    expect(mocks.createUser).toHaveBeenCalledWith({
      email: "friend@example.com",
      displayName: "Friend",
      passwordHash: "password-hash",
    });
    expect(mocks.signIn).toHaveBeenCalledWith("credentials", {
      email: "friend@example.com",
      password: "password123",
      redirectTo: "/invite/continue",
    });
    expect(cookieStore.delete).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.signIn.mock.calls)).not.toContain(rawToken);
  });

  test.each([
    ["mismatched, expired, or claimed", false],
    ["authorization failure", new Error("invitation database details")],
  ])("does not bypass signup for %s invitations", async (_label, outcome) => {
    vi.stubEnv("APP_INVITE_CODE", "");
    cookieStore = requestCookieStore(rawToken);
    mocks.cookies.mockResolvedValue(cookieStore);
    if (outcome instanceof Error) {
      mocks.isInvitationAuthorizedForSignup.mockRejectedValue(outcome);
    } else {
      mocks.isInvitationAuthorizedForSignup.mockResolvedValue(outcome);
    }

    await expect(signupAction({}, signupForm())).resolves.toEqual({
      error: "That invite code is not valid.",
    });

    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });

  test("lets anyone holding an active group share link create an account without the app code", async () => {
    const shareLinkToken = "link-id.signature";
    cookieStore = requestCookieStore(shareLinkToken);
    mocks.cookies.mockResolvedValue(cookieStore);
    mocks.isGroupShareLinkActive.mockResolvedValue(true);

    await expect(signupAction({}, signupForm())).resolves.toEqual({});

    expect(mocks.isGroupShareLinkActive).toHaveBeenCalledWith(
      { mocked: "db" },
      { rawToken: shareLinkToken, secret: "test-auth-secret" },
    );
    expect(mocks.isInvitationAuthorizedForSignup).not.toHaveBeenCalled();
    expect(mocks.createUser).toHaveBeenCalledWith({
      email: "friend@example.com",
      displayName: "Friend",
      passwordHash: "password-hash",
    });
    expect(mocks.signIn).toHaveBeenCalledWith("credentials", {
      email: "friend@example.com",
      password: "password123",
      redirectTo: "/invite/continue",
    });
  });

  test("says the group link stopped working once it is reset or turned off", async () => {
    cookieStore = requestCookieStore("link-id.signature");
    mocks.cookies.mockResolvedValue(cookieStore);
    mocks.isGroupShareLinkActive.mockResolvedValue(false);

    await expect(signupAction({}, signupForm())).resolves.toEqual({
      error: "This group link no longer works. Ask the group owner for a new one.",
    });
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  test("still accepts the app invite code once a group share link stops working", async () => {
    vi.stubEnv("APP_INVITE_CODE", "crew-code");
    cookieStore = requestCookieStore("link-id.signature");
    mocks.cookies.mockResolvedValue(cookieStore);
    mocks.isGroupShareLinkActive.mockResolvedValue(false);

    await expect(signupAction({}, signupForm("crew-code"))).resolves.toEqual({});
    expect(mocks.createUser).toHaveBeenCalled();
  });

  test("says the invitation timed out when its cookie expired while the form was open", async () => {
    const formData = signupForm();
    formData.set("_groupInvitation", "1");

    await expect(signupAction({}, formData)).resolves.toEqual({
      error: "Your invitation timed out. Open the link again to continue.",
    });
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  test("still requires the ordinary app invite code without an invitation cookie", async () => {
    await expect(signupAction({}, signupForm("wrong"))).resolves.toEqual({
      error: "That invite code is not valid.",
    });

    expect(mocks.isInvitationAuthorizedForSignup).not.toHaveBeenCalled();
    expect(mocks.createUser).not.toHaveBeenCalled();

    await expect(
      signupAction({}, signupForm("app-invite")),
    ).resolves.toEqual({});
    expect(mocks.createUser).toHaveBeenCalledTimes(1);
    expect(mocks.signIn).toHaveBeenLastCalledWith(
      "credentials",
      expect.objectContaining({ redirectTo: "/" }),
    );
  });

  test("uses explicit app-code intent without following a stale group invitation", async () => {
    cookieStore = requestCookieStore(rawToken);
    mocks.cookies.mockResolvedValue(cookieStore);
    mocks.isInvitationAuthorizedForSignup.mockResolvedValue(false);

    await expect(
      signupAction({}, signupForm("app-invite", "app-invite-code")),
    ).resolves.toEqual({});

    expect(mocks.isInvitationAuthorizedForSignup).not.toHaveBeenCalled();
    expect(mocks.createUser).toHaveBeenCalledTimes(1);
    expect(mocks.signIn).toHaveBeenCalledWith(
      "credentials",
      expect.objectContaining({ redirectTo: "/" }),
    );
    expect(cookieStore.delete).toHaveBeenCalledWith(
      GROUP_INVITATION_COOKIE_NAME,
    );
  });

  test("keeps signup unavailable when neither invitation path is configured", async () => {
    vi.stubEnv("APP_INVITE_CODE", "");

    await expect(signupAction({}, signupForm())).resolves.toEqual({
      error: "Signup is not configured yet. Add APP_INVITE_CODE in Vercel.",
    });

    expect(mocks.isInvitationAuthorizedForSignup).not.toHaveBeenCalled();
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  test("preserves the invitation cookie and sanitizes automatic sign-in failure", async () => {
    cookieStore = requestCookieStore(rawToken);
    mocks.cookies.mockResolvedValue(cookieStore);
    mocks.isInvitationAuthorizedForSignup.mockResolvedValue(true);
    mocks.signIn.mockRejectedValue(new AuthError());

    await expect(signupAction({}, signupForm())).resolves.toEqual({
      error: "Your account was created, but we could not sign you in.",
    });

    expect(mocks.createUser).toHaveBeenCalledTimes(1);
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });

  test("tells a new account how long to wait when automatic sign-in is rate limited", async () => {
    vi.stubEnv("APP_INVITE_CODE", "test-invite");
    mocks.signIn.mockRejectedValue(new mocks.SignInRateLimitedError(300));

    await expect(signupAction({}, signupForm("test-invite"))).resolves.toEqual({
      error:
        "Your account was created. Too many sign-in attempts. Try again in about 5 minutes.",
    });
  });
});

describe("invitation-aware authentication pages", () => {
  const rawToken = "never-render-this-invitation-token";

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUser.mockResolvedValue(null);
    mocks.cookies.mockResolvedValue(requestCookieStore());
    mocks.useActionState.mockReturnValue([{}, vi.fn(), false]);
    mocks.useState.mockReturnValue([false, vi.fn()]);
    vi.stubGlobal("React", React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test.each([
    [
      "login",
      LoginPage,
      LoginForm,
      "Sign in to accept your group invitation.",
      "/signup",
    ],
    [
      "signup",
      SignupPage,
      SignupForm,
      "Create an account to accept your group invitation.",
      "/login",
    ],
  ])(
    "passes only cookie presence to the %s form and renders an accessible banner",
    async (_label, Page, Form, banner, accountLink) => {
      const cookieStore = requestCookieStore(rawToken);
      mocks.cookies.mockResolvedValue(cookieStore);

      const page = await Page(pageProps());
      const formElement = collectElements(page).find(
        (element) => element.type === Form,
      );
      const form = Form({
        hasGroupInvitation: true,
        next: "/",
      } as Parameters<typeof Form>[0]);
      const status = collectElements(form).find(
        (element) => element.props.role === "status",
      );

      expect(cookieStore.get).toHaveBeenCalledWith(
        GROUP_INVITATION_COOKIE_NAME,
      );
      expect(formElement?.props).toEqual({ hasGroupInvitation: true, next: "/" });
      expect(textContent(status)).toBe(banner);
      expect(textContent(form)).not.toContain(rawToken);
      expect(
        collectElements(form).find(
          (element) => element.props.href === accountLink,
        ),
      ).toBeDefined();
    },
  );

  test("shows the invite code only for ordinary signup", () => {
    mocks.useActionState.mockReturnValue([{}, vi.fn(), false]);

    const ordinaryForm = SignupForm({
      hasGroupInvitation: false,
    } as Parameters<typeof SignupForm>[0]);
    const invitedForm = SignupForm({
      hasGroupInvitation: true,
    } as Parameters<typeof SignupForm>[0]);

    expect(
      collectElements(ordinaryForm).some(
        (element) => element.props.name === "inviteCode",
      ),
    ).toBe(true);
    expect(
      collectElements(invitedForm).some(
        (element) => element.props.name === "inviteCode",
      ),
    ).toBe(false);
  });

  test("reveals an accessible app invite-code fallback without exposing the token", () => {
    const setUseAppInviteCode = vi.fn();
    mocks.useState.mockReturnValue([false, setUseAppInviteCode]);

    const initialForm = SignupForm({
      hasGroupInvitation: true,
    } as Parameters<typeof SignupForm>[0]);
    const toggle = collectElements(initialForm).find(
      (element) =>
        element.props.type === "button" &&
        textContent(element.props.children) === "Use app invite code instead",
    );

    expect(toggle?.props).toEqual(
      expect.objectContaining({
        "aria-controls": "signup-invite-code",
        "aria-expanded": false,
      }),
    );
    expect(
      collectElements(initialForm).some(
        (element) => element.props.name === "inviteCode",
      ),
    ).toBe(false);

    (toggle?.props.onClick as (() => void) | undefined)?.();
    expect(setUseAppInviteCode).toHaveBeenCalledWith(true);

    mocks.useState.mockReturnValue([true, setUseAppInviteCode]);
    const revealedForm = SignupForm({
      hasGroupInvitation: true,
    } as Parameters<typeof SignupForm>[0]);
    const inviteCode = collectElements(revealedForm).find(
      (element) => element.props.name === "inviteCode",
    );
    const signupIntent = collectElements(revealedForm).find(
      (element) => element.props.name === "_signupIntent",
    );
    const status = collectElements(revealedForm).find(
      (element) => element.props.role === "status",
    );

    expect(inviteCode?.props).toEqual(
      expect.objectContaining({
        id: "signup-invite-code",
        required: true,
      }),
    );
    expect(signupIntent?.props).toEqual(
      expect.objectContaining({
        type: "hidden",
        value: "app-invite-code",
      }),
    );
    expect(textContent(status)).toContain(
      "Use your app invite code to create your account.",
    );
    expect(textContent(revealedForm)).not.toContain(rawToken);
  });

  test("associates auth labels with stable autocomplete-enabled inputs", () => {
    const forms = [
      {
        tree: LoginForm({ hasGroupInvitation: false, next: "/" }),
        fields: [
          ["email", "login-email", "email"],
          ["password", "login-password", "current-password"],
        ],
      },
      {
        tree: SignupForm({ hasGroupInvitation: false, next: "/" }),
        fields: [
          ["displayName", "signup-display-name", "name"],
          ["email", "signup-email", "email"],
          ["password", "signup-password", "new-password"],
          ["inviteCode", "signup-invite-code", "off"],
        ],
      },
    ] as const;

    for (const { tree, fields } of forms) {
      const elements = collectElements(tree);
      for (const [name, id, autoComplete] of fields) {
        expect(
          elements.find((element) => element.props.name === name)?.props,
        ).toEqual(expect.objectContaining({ id, autoComplete }));
        expect(
          elements.find((element) => element.props.htmlFor === id),
        ).toBeDefined();
      }
    }
  });

  test.each([
    ["login", LoginPage, LoginForm, "/signup"],
    ["signup", SignupPage, SignupForm, "/login"],
  ])(
    "carries a safe return path through the %s form",
    async (_label, Page, Form, otherPage) => {
      const page = await Page(pageProps("/groups/g1"));
      const formElement = collectElements(page).find(
        (element) => element.type === Form,
      );
      const form = Form({
        hasGroupInvitation: false,
        next: "/groups/g1",
      } as Parameters<typeof Form>[0]);
      const elements = collectElements(form);

      expect(formElement?.props.next).toBe("/groups/g1");
      expect(
        elements.find((element) => element.props.name === "next")?.props,
      ).toEqual(expect.objectContaining({ type: "hidden", value: "/groups/g1" }));
      expect(
        elements.find(
          (element) =>
            element.props.href === `${otherPage}?next=%2Fgroups%2Fg1`,
        ),
      ).toBeDefined();
    },
  );

  test.each([
    ["login", LoginPage, LoginForm],
    ["signup", SignupPage, SignupForm],
  ])("drops an unsafe return path on the %s page", async (_label, Page, Form) => {
    const page = await Page(pageProps("//evil.example"));
    const formElement = collectElements(page).find(
      (element) => element.type === Form,
    );

    expect(formElement?.props.next).toBe("/");
  });

  test.each([
    ["login", LoginPage],
    ["signup", SignupPage],
  ])("sends a signed-in user on the %s page to the return path", async (
    _label,
    Page,
  ) => {
    const redirectError = new Error("NEXT_REDIRECT");
    mocks.getCurrentUser.mockResolvedValue({ id: "user-1" });
    mocks.redirect.mockImplementation(() => {
      throw redirectError;
    });

    await expect(Page(pageProps("/groups/g1"))).rejects.toBe(redirectError);

    expect(mocks.redirect).toHaveBeenCalledWith("/groups/g1");
  });

  test("does not instruct invited signup users to enter a hidden code", async () => {
    mocks.cookies.mockResolvedValue(requestCookieStore(rawToken));

    const page = await SignupPage(pageProps());

    expect(textContent(page)).toContain(
      "Set up your account, then continue to your shared group.",
    );
    expect(textContent(page)).not.toContain("Use the shared invite code");
  });

  test("uses a native non-prefetching fallback for the claim continuation", () => {
    mocks.useEffect.mockImplementation(() => undefined);

    const page = ContinueInvitationPage();
    const fallback = collectElements(page).find(
      (element) => element.props.href === "/invite/claim",
    );

    expect(fallback?.type).toBe("a");
    expect(textContent(fallback)).toBe("Continue");
  });

  test.each([
    ["login", LoginPage],
    ["signup", SignupPage],
  ])("redirects authenticated invited users from %s to claim", async (
    _label,
    Page,
  ) => {
    const redirectError = new Error("NEXT_REDIRECT");
    mocks.getCurrentUser.mockResolvedValue({ id: "user-1" });
    mocks.cookies.mockResolvedValue(requestCookieStore(rawToken));
    mocks.redirect.mockImplementation(() => {
      throw redirectError;
    });

    await expect(Page(pageProps())).rejects.toBe(redirectError);

    expect(mocks.redirect).toHaveBeenCalledWith("/invite/claim");
  });

  test.each([
    ["login", LoginPage],
    ["signup", SignupPage],
  ])("keeps the authenticated ordinary %s redirect", async (_label, Page) => {
    const redirectError = new Error("NEXT_REDIRECT");
    mocks.getCurrentUser.mockResolvedValue({ id: "user-1" });
    mocks.redirect.mockImplementation(() => {
      throw redirectError;
    });

    await expect(Page(pageProps())).rejects.toBe(redirectError);

    expect(mocks.redirect).toHaveBeenCalledWith("/");
  });
});

