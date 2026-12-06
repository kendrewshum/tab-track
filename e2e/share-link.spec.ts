import { expect, test, type Browser, type Page } from "@playwright/test";

import { createGroupLink, createTestGroup, readGroupLink, signUpAndLogin } from "./helpers";

function uniqueSuffix() {
  return `${Date.now()}-${Math.round(Math.random() * 10_000)}`;
}

function appAccessSection(page: Page) {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "App Access" }) });
}

function youBadgeRow(page: Page) {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Balances" }) })
    .getByText("you", { exact: true })
    .locator("xpath=..");
}

async function createGroupWithLink(page: Page, groupName: string, memberNames: string[]) {
  const groupId = await createTestGroup(page, groupName, memberNames);
  return { groupId, link: await createGroupLink(page) };
}

async function withVisitor<T>(browser: Browser, run: (page: Page) => Promise<T>) {
  const context = await browser.newContext();
  try {
    return await run(await context.newPage());
  } finally {
    await context.close();
  }
}

test.describe("Group share link", () => {
  test("a new person opens the link, signs up without an invite code, and lands in the group as themselves", async ({
    page,
    browser,
    browserName,
  }) => {
    const suffix = uniqueSuffix();
    const groupName = `Link Cabin ${suffix}`;
    const newcomerEmail = `link-newcomer-${suffix}@example.com`;
    const { groupId, link } = await createGroupWithLink(page, groupName, ["Owner", "Riley"]);

    if (browserName === "chromium") {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.getByRole("button", { name: "Copy link" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await withVisitor(browser, async (visitor) => {
      await visitor.goto(link);
      await expect(visitor).toHaveURL(/\/login\?invitation=1$/);
      await visitor.getByRole("link", { name: "Create an account" }).click();
      await expect(visitor).toHaveURL("/signup");
      await expect(visitor.getByLabel("Invite Code")).toHaveCount(0);

      await visitor.getByLabel("Name").fill("Riley");
      await visitor.getByLabel("Email").fill(newcomerEmail);
      await visitor.getByLabel("Password").fill("password123");
      await visitor.getByRole("button", { name: "Create Account" }).click();

      await expect(visitor).toHaveURL(`/groups/${groupId}`);
      await expect(visitor.getByRole("heading", { name: groupName })).toBeVisible();
      await expect(youBadgeRow(visitor)).toContainText("Riley");
      await expect(visitor.getByRole("heading", { name: "Which one is you?" })).toHaveCount(0);
      await expect(visitor.getByRole("heading", { name: "App Access" })).toHaveCount(0);
    });

    await page.reload();
    await expect(appAccessSection(page).getByText(newcomerEmail, { exact: true })).toBeVisible();
    await expect(page.getByText("2 members ·")).toBeVisible();
  });

  test("a signed-in account joins straight away, and opening the link again changes nothing", async ({
    page,
    browser,
  }) => {
    const suffix = uniqueSuffix();
    const groupName = `Link Flat ${suffix}`;
    const { groupId, link } = await createGroupWithLink(page, groupName, ["Owner"]);

    const member = await withVisitor(browser, async (visitor) => {
      const account = await signUpAndLogin(visitor);
      await visitor.goto(link);
      await expect(visitor).toHaveURL(`/groups/${groupId}`);
      await expect(youBadgeRow(visitor)).toContainText(account.displayName);

      await visitor.goto(link);
      await expect(visitor).toHaveURL(`/groups/${groupId}`);
      return account;
    });

    await page.reload();
    await expect(appAccessSection(page).getByText(member.email, { exact: true })).toHaveCount(1);
    await expect(page.getByText("2 members ·")).toBeVisible();
  });

  test("resetting the link stops the old one, and turning it off stops the new one", async ({
    page,
    browser,
  }) => {
    const suffix = uniqueSuffix();
    const { groupId, link: oldLink } = await createGroupWithLink(
      page,
      `Link Reset ${suffix}`,
      ["Owner"],
    );

    await page.getByRole("button", { name: "Reset link" }).click();
    await page.getByRole("button", { name: "Confirm reset" }).click();
    await expect(page.getByText("Group link reset. The old link no longer works.")).toBeVisible();
    const newLink = await readGroupLink(page);
    expect(newLink).not.toBe(oldLink);

    await withVisitor(browser, async (visitor) => {
      await signUpAndLogin(visitor);

      await visitor.goto(oldLink);
      await expect(visitor).toHaveURL("/invite/result?status=unavailable");
      await expect(visitor.getByRole("heading", { name: "Invitation unavailable" })).toBeVisible();

      await visitor.goto(newLink);
      await expect(visitor).toHaveURL(`/groups/${groupId}`);
    });

    await page.getByRole("button", { name: "Turn off" }).click();
    await page.getByRole("button", { name: "Confirm turn off" }).click();
    await expect(page.getByText("Group link turned off.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create group link" })).toBeVisible();
    await expect(appAccessSection(page).getByRole("textbox", { name: "Group link" })).toHaveCount(0);

    await withVisitor(browser, async (visitor) => {
      await visitor.goto(newLink);
      await expect(visitor).toHaveURL("/invite/result?status=unavailable");
    });
  });

  test("when copying is blocked, the link is selected for copying by hand", async ({ browser }) => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    });

    try {
      const page = await context.newPage();
      const { link } = await createGroupWithLink(page, `Link Manual ${uniqueSuffix()}`, ["Owner"]);

      await page.getByRole("button", { name: "Copy link" }).click();
      await expect(
        page.getByRole("alert").filter({ hasText: "Copy the link from the box above." }),
      ).toBeVisible();
      const field = page.getByRole("textbox", { name: "Group link" });
      await expect(field).toHaveValue(link);
      await expect(field).toBeFocused();
    } finally {
      await context.close();
    }
  });
});
