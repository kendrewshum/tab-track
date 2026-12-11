import { expect, test, type Page } from "@playwright/test";

import {
  appAccessSection,
  createGroupLink,
  DEFAULT_INVITE_CODE,
  fillLogin,
  joinWithGroupLink,
  optionValue,
  pickSelfMember,
  signIn,
  signUpAndLogin,
  whichOneIsYouCard,
  youBadgeRow,
} from "./helpers";
import { legacyFriendEmail } from "./legacy-access";
import { seedEmailInvitation } from "./seed-invitation";

const LOGIN_MISMATCH =
  "That email and password don't match. Check them and try again.";
const SIGN_IN_LOCKOUT =
  /^Too many sign-in attempts\. Try again in about \d+ minutes?\.$/;

async function submitLogin(page: Page, email: string, password: string) {
  await page.goto("/login");
  await fillLogin(page, email, password);
}

function groupIdFromPath(groupPath: string): string {
  return groupPath.split("/").at(-1)!;
}

function accountAccessRow(page: Page, email: string) {
  return appAccessSection(page)
    .getByRole("heading", { name: "Accounts" })
    .locator("xpath=following-sibling::div[1]")
    .locator(":scope > div")
    .filter({ has: page.getByText(email, { exact: true }) })
    .filter({ has: page.getByLabel("Appears as") });
}

function pendingInvitationRow(page: Page, email: string) {
  return appAccessSection(page)
    .getByRole("heading", { name: "Pending invitations" })
    .locator("xpath=following-sibling::div[1]")
    .locator(":scope > div")
    .filter({ has: page.getByText(email, { exact: true }) });
}

async function createInvitationGroup(
  page: Page,
  groupName: string,
): Promise<string> {
  await page.goto("/groups/new");
  await expect(page.getByRole("heading", { name: "New Group" })).toBeVisible();
  await page
    .getByPlaceholder("e.g. Tokyo Trip, Apartment")
    .fill(groupName);
  await page.getByLabel("Your name in this group").fill("Owner");
  await page.getByPlaceholder("Friend 1").fill("Guest");
  await page.getByRole("button", { name: "Create Group" }).click();
  await page.waitForURL(
    (url) =>
      /^\/groups\/[^/]+$/.test(url.pathname) &&
      url.pathname !== "/groups/new",
  );

  return new URL(page.url()).pathname;
}

test.describe("Authentication and legacy group access", () => {
  test("unauthenticated users are redirected to the sign-in page", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveURL("/login");
    await expect(page.getByRole("heading", { name: "Sign In" })).toBeVisible();
  });

  test("signing in from a deep link returns to that page", async ({ page }) => {
    const account = await signUpAndLogin(page);
    const groupPath = await createInvitationGroup(page, "Deep Link Trip");
    await page.getByRole("button", { name: /Sign Out/i }).click();
    await expect(page).toHaveURL("/login");

    await page.goto(groupPath);
    await expect(page).toHaveURL(
      `/login?next=${encodeURIComponent(groupPath)}`,
    );
    await fillLogin(page, account.email, account.password);

    await expect(page).toHaveURL(groupPath);
    await expect(
      page.getByRole("heading", { name: "Deep Link Trip" }),
    ).toBeVisible();
  });

  test("an off-site return path falls back to the home page", async ({ page }) => {
    const account = await signUpAndLogin(page);
    await page.getByRole("button", { name: /Sign Out/i }).click();
    await expect(page).toHaveURL("/login");

    await page.goto("/login?next=//evil.example");
    await fillLogin(page, account.email, account.password);

    await expect(page).toHaveURL("/");
    await expect(page.getByText("No groups yet")).toBeVisible();
  });

  test("creating an account from a deep link returns to that page", async ({ page }) => {
    await page.goto("/groups/new");
    await expect(page).toHaveURL("/login?next=%2Fgroups%2Fnew");
    await page.getByRole("link", { name: "Create an account" }).click();
    await expect(page).toHaveURL("/signup?next=%2Fgroups%2Fnew");

    await page.getByPlaceholder("Your name").fill("Deep Link Signup");
    await page
      .getByPlaceholder("you@example.com")
      .fill(`deep-link-${Date.now()}@example.com`);
    await page.getByPlaceholder("At least 8 characters").fill("password123");
    await page
      .getByPlaceholder("Enter invite code")
      .fill(DEFAULT_INVITE_CODE);
    await page.getByRole("button", { name: "Create Account" }).click();

    await expect(page).toHaveURL("/groups/new");
    await expect(page.getByRole("heading", { name: "New Group" })).toBeVisible();
  });

  test("the password toggle shows and hides the password without submitting", async ({
    page,
  }) => {
    await page.goto("/login");
    const password = page.getByLabel("Password");
    await password.fill("secret-password");
    await expect(password).toHaveAttribute("type", "password");

    const toggle = page.getByRole("button", { name: "Show password" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    const box = await toggle.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);

    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("secret-password");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    await toggle.click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(page).toHaveURL("/login");
    await expect(page.locator("form").getByRole("alert")).toHaveCount(0);

    // Submitting with the password shown hides it again.
    await page
      .getByPlaceholder("you@example.com")
      .fill(`toggle-${Date.now()}@example.com`);
    await password.fill("wrong-password");
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      LOGIN_MISMATCH,
    );
    await expect(password).toHaveAttribute("type", "password");
  });

  test("signup creates an account and login works after signing out", async ({ page }) => {
    const account = await signUpAndLogin(page);

    await expect(page.getByText("No groups yet")).toBeVisible();
    await page.getByRole("button", { name: /Sign Out/i }).click();
    await expect(page).toHaveURL("/login");

    await signIn(page, account);
    await expect(page.getByText("No groups yet")).toBeVisible();
  });

  test("repeated failed logins are throttled without revealing account state", async ({
    page,
  }) => {
    const account = await signUpAndLogin(page);
    await page.getByRole("button", { name: /Sign Out/i }).click();
    await expect(page).toHaveURL("/login");

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await submitLogin(page, account.email, "wrong-password");
      await expect(page.locator("form").getByRole("alert")).toHaveText(
        LOGIN_MISMATCH,
      );
    }

    await submitLogin(page, account.email, account.password);

    await expect(page).toHaveURL("/login");
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      SIGN_IN_LOCKOUT,
    );
    await expect(page.locator("form").getByRole("alert")).not.toContainText(account.email);
  });

  test("an email with no account gets the same mismatch and lockout messages", async ({
    page,
  }) => {
    const email = `no-account-${Date.now()}@example.com`;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await submitLogin(page, email, "wrong-password");
      await expect(page.locator("form").getByRole("alert")).toHaveText(
        LOGIN_MISMATCH,
      );
    }

    await submitLogin(page, email, "wrong-password");
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      SIGN_IN_LOCKOUT,
    );
  });

  test("repeated invalid invite attempts throttle signup", async ({ page }) => {
    const email = `throttled-signup-${Date.now()}@example.com`;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await page.goto("/signup");
      await page.getByPlaceholder("Your name").fill("Throttled Signup");
      await page.getByPlaceholder("you@example.com").fill(email);
      await page.getByPlaceholder("At least 8 characters").fill("password123");
      await page.getByPlaceholder("Enter invite code").fill("wrong-invite");
      await page.getByRole("button", { name: "Create Account" }).click();
      await expect(page.locator("form").getByRole("alert")).toHaveText(
        "That invite code is not valid.",
      );
    }

    await page.goto("/signup");
    await page.getByPlaceholder("Your name").fill("Throttled Signup");
    await page.getByPlaceholder("you@example.com").fill(email);
    await page.getByPlaceholder("At least 8 characters").fill("password123");
    await page.getByPlaceholder("Enter invite code").fill("test-invite-code");
    await page.getByRole("button", { name: "Create Account" }).click();

    await expect(page).toHaveURL("/signup");
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      /^Too many sign-up attempts\. Try again in about \d+ minutes?\.$/,
    );
    await expect(page.locator("form").getByRole("alert")).not.toContainText(email);
  });

  test("a mapped legacy user sees the existing Austin 2026 group and its expenses", async ({
    page,
  }, testInfo) => {
    await signUpAndLogin(page, {
      displayName: "Austin Friend",
      email: legacyFriendEmail(testInfo.project.name),
    });

    await expect(page.getByRole("link", { name: /Austin 2026/i })).toBeVisible();
    await page.getByRole("link", { name: /Austin 2026/i }).click();

    await expect(page.getByRole("heading", { name: "Austin 2026" })).toBeVisible();
    await expect(
      page
        .locator("section")
        .filter({ has: page.getByRole("heading", { name: "Expenses" }) })
        .getByText("Flights", { exact: true })
    ).toBeVisible();
  });

  test("an unmapped user does not see the legacy Austin 2026 group", async ({ page }) => {
    await signUpAndLogin(page, { displayName: "Other Friend" });

    await expect(page.getByRole("link", { name: /Austin 2026/i })).toHaveCount(0);
  });

  test("a registered account joins with the group link and says which name is theirs", async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.round(Math.random() * 10_000)}`;
    const ownerContext = await browser.newContext();
    const guestContext = await browser.newContext();

    try {
      const ownerPage = await ownerContext.newPage();
      const guestPage = await guestContext.newPage();
      const groupName = `Shared Weekend ${suffix}`;

      await signUpAndLogin(ownerPage, {
        displayName: `Share Owner ${suffix}`,
        email: `share-owner-${suffix}@example.com`,
      });
      const groupPath = await createInvitationGroup(ownerPage, groupName);
      const link = await createGroupLink(ownerPage);

      const guest = await signUpAndLogin(guestPage, {
        displayName: `Share Guest ${suffix}`,
        email: `share-guest-${suffix}@example.com`,
      });
      await joinWithGroupLink(guestPage, link);
      await expect(guestPage).toHaveURL(groupPath);

      // "Share Guest" matches no name, and the owner added "Guest", so the
      // app asks instead of adding a second entry for the same person.
      const claimCard = whichOneIsYouCard(guestPage);
      await expect(claimCard).toBeVisible();
      await expect(claimCard.getByRole("radio", { name: "Owner", exact: true })).toHaveCount(0);
      await pickSelfMember(guestPage, "Guest");
      await expect(youBadgeRow(guestPage)).toContainText("Guest");

      await expect(guestPage.getByRole("heading", { name: "App Access" })).toHaveCount(0);
      await expect(guestPage.getByRole("button", { name: "Delete group" })).toHaveCount(0);
      await guestPage.getByPlaceholder("Add a member…").fill("Late Joiner");
      await guestPage.getByRole("button", { name: "Add" }).click();
      await expect(
        guestPage
          .locator("section")
          .filter({ has: guestPage.getByRole("heading", { name: "Members" }) })
          .getByText("Late Joiner", { exact: true })
      ).toBeVisible();

      await ownerPage.reload();
      const guestAccountRow = accountAccessRow(ownerPage, guest.email);
      await expect(guestAccountRow.getByLabel("Appears as")).toHaveValue(
        await optionValue(guestAccountRow.getByRole("option", { name: "Guest" })),
      );
    } finally {
      await guestContext.close();
      await ownerContext.close();
    }
  });
});

test.describe("Email invitations sent before group links", () => {
  test.describe.configure({ timeout: 60_000 });

  test("an unregistered recipient creates the invited account and joins as the chosen member", async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.round(Math.random() * 10_000)}`;
    const ownerContext = await browser.newContext();
    const recipientContext = await browser.newContext();

    try {
      const ownerPage = await ownerContext.newPage();
      const recipientPage = await recipientContext.newPage();
      const groupName = `Invited Cabin ${suffix}`;
      const recipientEmail = `invited-recipient-${suffix}@example.com`;

      await signUpAndLogin(ownerPage, {
        displayName: `Invitation Owner ${suffix}`,
        email: `invitation-owner-${suffix}@example.com`,
      });
      const groupPath = await createInvitationGroup(ownerPage, groupName);
      const invitationPath = await seedEmailInvitation({
        groupId: groupIdFromPath(groupPath),
        email: recipientEmail,
        memberName: "Guest",
      });

      await ownerPage.reload();
      await expect(ownerPage.getByRole("button", { name: "Share Group" })).toHaveCount(0);
      const pendingRow = pendingInvitationRow(ownerPage, recipientEmail);
      await expect(pendingRow.getByText(recipientEmail, { exact: true })).toBeVisible();
      await expect(pendingRow.getByText("Joins as: Guest")).toBeVisible();
      await expect(pendingRow.getByText(/^Expires /)).toBeVisible();
      await expect(accountAccessRow(ownerPage, recipientEmail)).toHaveCount(0);
      await expect(pendingRow).not.toContainText(invitationPath);

      await recipientPage.goto(invitationPath);
      await expect(recipientPage).toHaveURL(/\/login\?invitation=1$/);
      await expect(
        recipientPage.getByText("Sign in to accept your group invitation."),
      ).toBeVisible();
      await expect(recipientPage).not.toHaveURL(/\/invite\//);

      await recipientPage.getByRole("link", { name: "Create an account" }).click();
      await expect(recipientPage).toHaveURL("/signup");
      await expect(
        recipientPage.getByText("Create an account to accept your group invitation."),
      ).toBeVisible();
      await expect(recipientPage.getByLabel("Invite Code")).toHaveCount(0);
      expect(
        await recipientPage.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);

      await recipientPage.getByLabel("Name").fill(`Invitation Guest ${suffix}`);
      await recipientPage.getByLabel("Email").fill(recipientEmail);
      await recipientPage.getByLabel("Password").fill("password123");
      await recipientPage.getByRole("button", { name: "Create Account" }).click();

      await expect(recipientPage).toHaveURL(groupPath);
      await expect(recipientPage.getByRole("heading", { name: groupName })).toBeVisible();
      await expect(recipientPage.getByRole("heading", { name: "App Access" })).toHaveCount(0);
      await expect(recipientPage.getByRole("button", { name: "Delete group" })).toHaveCount(0);

      await ownerPage.reload();
      await expect(pendingInvitationRow(ownerPage, recipientEmail)).toHaveCount(0);
      const recipientAccountRow = accountAccessRow(ownerPage, recipientEmail);
      await expect(
        recipientAccountRow.getByText(recipientEmail, { exact: true }),
      ).toBeVisible();
      await expect(recipientAccountRow.getByLabel("Appears as")).toHaveValue(
        await optionValue(recipientAccountRow.getByRole("option", { name: "Guest" })),
      );
      await expect(appAccessSection(ownerPage)).not.toContainText(invitationPath);
    } finally {
      await recipientContext.close();
      await ownerContext.close();
    }
  });

  test("an invited recipient joins under their own name with nobody linking anything", async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.round(Math.random() * 10_000)}`;
    const ownerContext = await browser.newContext();
    const recipientContext = await browser.newContext();

    try {
      const ownerPage = await ownerContext.newPage();
      const recipientPage = await recipientContext.newPage();
      const groupName = `Self Join Cabin ${suffix}`;
      const recipientEmail = `self-join-${suffix}@example.com`;
      const recipientName = `Priya ${suffix}`;

      await signUpAndLogin(ownerPage, {
        displayName: `Self Join Owner ${suffix}`,
        email: `self-join-owner-${suffix}@example.com`,
      });
      const groupPath = await createInvitationGroup(ownerPage, groupName);
      const invitationPath = await seedEmailInvitation({
        groupId: groupIdFromPath(groupPath),
        email: recipientEmail,
      });
      await ownerPage.reload();
      await expect(
        pendingInvitationRow(ownerPage, recipientEmail).getByText(
          "Joins as: a new member using their name",
        ),
      ).toBeVisible();

      await recipientPage.goto(invitationPath);
      await recipientPage.getByRole("link", { name: "Create an account" }).click();
      await recipientPage.getByLabel("Name").fill(recipientName);
      await recipientPage.getByLabel("Email").fill(recipientEmail);
      await recipientPage.getByLabel("Password").fill("password123");
      await recipientPage.getByRole("button", { name: "Create Account" }).click();

      await expect(recipientPage).toHaveURL(groupPath);
      await expect(recipientPage.getByText("3 members")).toBeVisible();
      const youBadge = recipientPage
        .locator("section")
        .filter({ has: recipientPage.getByRole("heading", { name: "Balances" }) })
        .getByText("you", { exact: true });
      await expect(youBadge).toHaveCount(1);
      await expect(youBadge.locator("xpath=..")).toContainText(recipientName);
      await expect(
        recipientPage.getByRole("heading", { name: "Which one is you?" }),
      ).toHaveCount(0);

      await recipientPage.goto(`${groupPath}/expenses/new`);
      await expect(
        recipientPage.getByRole("combobox", { name: /Paid by/i }).locator("option:checked"),
      ).toHaveText(recipientName);

      await ownerPage.reload();
      await expect(
        accountAccessRow(ownerPage, recipientEmail)
          .getByLabel("Appears as")
          .locator("option:checked"),
      ).toHaveText(recipientName);
    } finally {
      await recipientContext.close();
      await ownerContext.close();
    }
  });

  test("a claimed invitation cannot be replayed", async ({ browser }) => {
    const suffix = `${Date.now()}-${Math.round(Math.random() * 10_000)}`;
    const ownerContext = await browser.newContext();
    const recipientContext = await browser.newContext();
    const replayContext = await browser.newContext();

    try {
      const ownerPage = await ownerContext.newPage();
      const recipientPage = await recipientContext.newPage();
      const replayPage = await replayContext.newPage();
      const groupName = `Replay Cabin ${suffix}`;
      const recipientEmail = `consumed-${suffix}@example.com`;

      await signUpAndLogin(ownerPage, {
        displayName: `Replay Owner ${suffix}`,
        email: `replay-owner-${suffix}@example.com`,
      });
      const groupPath = await createInvitationGroup(ownerPage, groupName);
      const invitationPath = await seedEmailInvitation({
        groupId: groupIdFromPath(groupPath),
        email: recipientEmail,
        memberName: "Guest",
      });

      await recipientPage.goto(invitationPath);
      await recipientPage.getByRole("link", { name: "Create an account" }).click();
      await recipientPage.getByLabel("Name").fill(`Consumed Guest ${suffix}`);
      await recipientPage.getByLabel("Email").fill(recipientEmail);
      await recipientPage.getByLabel("Password").fill("password123");
      await recipientPage.getByRole("button", { name: "Create Account" }).click();
      await expect(recipientPage.getByRole("heading", { name: groupName })).toBeVisible();

      await replayPage.goto(invitationPath);
      await expect(
        replayPage.getByRole("heading", { name: "Invitation unavailable" }),
      ).toBeVisible();
      await expect(replayPage.locator("body")).not.toContainText(recipientEmail);
      await expect(replayPage.locator("body")).not.toContainText(groupName);
      await expect(replayPage.locator("body")).not.toContainText(invitationPath);
    } finally {
      await replayContext.close();
      await recipientContext.close();
      await ownerContext.close();
    }
  });

  test("a mismatched signed-in account can sign out without losing the invitation", async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.round(Math.random() * 10_000)}`;
    const ownerContext = await browser.newContext();
    const mismatchedContext = await browser.newContext();

    try {
      const ownerPage = await ownerContext.newPage();
      const mismatchedPage = await mismatchedContext.newPage();
      const groupName = `Mismatch Cabin ${suffix}`;
      const targetEmail = `mismatch-target-${suffix}@example.com`;

      await signUpAndLogin(ownerPage, {
        displayName: `Mismatch Owner ${suffix}`,
        email: `mismatch-owner-${suffix}@example.com`,
      });
      const groupPath = await createInvitationGroup(ownerPage, groupName);
      const invitationPath = await seedEmailInvitation({
        groupId: groupIdFromPath(groupPath),
        email: targetEmail,
      });

      await signUpAndLogin(mismatchedPage, {
        displayName: `Wrong Account ${suffix}`,
        email: `wrong-account-${suffix}@example.com`,
      });
      await mismatchedPage.goto(invitationPath);

      await expect(mismatchedPage).toHaveURL(
        "/invite/result?status=account-mismatch",
      );
      await expect(
        mismatchedPage.getByRole("heading", { name: "Use the invited account" }),
      ).toBeVisible();
      await expect(mismatchedPage.locator("body")).not.toContainText(targetEmail);
      await expect(mismatchedPage.locator("body")).not.toContainText(groupName);
      await expect(mismatchedPage.locator("body")).not.toContainText(invitationPath);

      await mismatchedPage
        .getByRole("heading", { name: "Use the invited account" })
        .locator("xpath=ancestor::section")
        .getByRole("button", { name: "Sign Out" })
        .click();
      await expect(mismatchedPage).toHaveURL("/login");
      await expect(
        mismatchedPage.getByText("Sign in to accept your group invitation."),
      ).toBeVisible();
      await expect(mismatchedPage).not.toHaveURL(/\/invite\//);
      await expect(mismatchedPage.locator("body")).not.toContainText(invitationPath);

      await mismatchedPage
        .getByRole("link", { name: "Create an account" })
        .click();
      await expect(mismatchedPage).toHaveURL("/signup");
      await expect(
        mismatchedPage.getByText("Create an account to accept your group invitation."),
      ).toBeVisible();
      await mismatchedPage.getByLabel("Name").fill(`Invited Account ${suffix}`);
      await mismatchedPage.getByLabel("Email").fill(targetEmail);
      await mismatchedPage.getByLabel("Password").fill("password123");
      await mismatchedPage
        .getByRole("button", { name: "Create Account" })
        .click();

      await expect(mismatchedPage).toHaveURL(groupPath);
      await expect(
        mismatchedPage.getByRole("heading", { name: groupName }),
      ).toBeVisible();
      await expect(
        mismatchedPage.getByRole("heading", { name: "App Access" }),
      ).toHaveCount(0);
      await expect(mismatchedPage.locator("body")).not.toContainText(invitationPath);

      await ownerPage.reload();
      await expect(pendingInvitationRow(ownerPage, targetEmail)).toHaveCount(0);
      const targetAccountRow = accountAccessRow(ownerPage, targetEmail);
      await expect(
        targetAccountRow.getByText(targetEmail, { exact: true }),
      ).toBeVisible();
      // No member was chosen, so the account joined under its own name.
      await expect(
        targetAccountRow.getByLabel("Appears as").locator("option:checked"),
      ).toHaveText(`Invited Account ${suffix}`);
    } finally {
      await mismatchedContext.close();
      await ownerContext.close();
    }
  });

  test("an app invite code bypasses a group invitation cookie", async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.round(Math.random() * 10_000)}`;
    const ownerContext = await browser.newContext();
    const recipientContext = await browser.newContext();

    try {
      const ownerPage = await ownerContext.newPage();
      const recipientPage = await recipientContext.newPage();
      const groupName = `Fallback Cabin ${suffix}`;
      const recipientEmail = `fallback-recipient-${suffix}@example.com`;

      await signUpAndLogin(ownerPage, {
        displayName: `Fallback Owner ${suffix}`,
        email: `fallback-owner-${suffix}@example.com`,
      });
      const groupPath = await createInvitationGroup(ownerPage, groupName);
      const invitationPath = await seedEmailInvitation({
        groupId: groupIdFromPath(groupPath),
        email: recipientEmail,
      });

      await recipientPage.goto(invitationPath);
      await recipientPage.getByRole("link", { name: "Create an account" }).click();
      await expect(recipientPage).toHaveURL("/signup");

      await recipientPage
        .getByRole("button", { name: "Use app invite code instead" })
        .click();
      await expect(recipientPage.getByLabel("Invite Code")).toBeVisible();
      await recipientPage.getByLabel("Name").fill(`Fallback Guest ${suffix}`);
      await recipientPage.getByLabel("Email").fill(recipientEmail);
      await recipientPage.getByLabel("Password").fill("password123");
      await recipientPage.getByLabel("Invite Code").fill("test-invite-code");
      await recipientPage.getByRole("button", { name: "Create Account" }).click();

      await expect(recipientPage).toHaveURL("/");
      await expect(recipientPage.getByText("No groups yet")).toBeVisible();
      await expect(recipientPage.locator("body")).not.toContainText(invitationPath);
    } finally {
      await recipientContext.close();
      await ownerContext.close();
    }
  });
});
