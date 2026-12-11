import {
  expect,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import { extractCreatedGroupId } from "../src/lib/group-url";

/** The `value` of an <option>, failing the test if the option has none. */
export async function optionValue(option: Locator): Promise<string> {
  const value = await option.getAttribute("value");
  if (value === null) {
    throw new Error("Expected the option to have a value attribute");
  }
  return value;
}

export type TestAccount = {
  displayName: string;
  email: string;
  password: string;
};

export const DEFAULT_INVITE_CODE = process.env.E2E_APP_INVITE_CODE ?? "test-invite-code";

export function uniqueSuffix(): string {
  return `${Date.now()}-${Math.round(Math.random() * 10_000)}`;
}

function buildRandomAccount(overrides?: Partial<TestAccount>): TestAccount {
  const suffix = uniqueSuffix();

  return {
    displayName: overrides?.displayName ?? `Test User ${suffix}`,
    email: overrides?.email ?? `test-${suffix}@example.com`,
    password: overrides?.password ?? "password123",
  };
}

export async function signUpAndLogin(
  page: Page,
  overrides?: Partial<TestAccount>
): Promise<TestAccount> {
  const account = buildRandomAccount(overrides);

  await page.goto("/signup");
  await page.getByPlaceholder("Your name").fill(account.displayName);
  await page.getByPlaceholder("you@example.com").fill(account.email);
  await page.getByPlaceholder("At least 8 characters").fill(account.password);
  await page.getByPlaceholder("Enter invite code").fill(DEFAULT_INVITE_CODE);
  await page.getByRole("button", { name: "Create Account" }).click();

  await page.waitForURL("/");
  await expect(page.getByRole("button", { name: /Sign Out/i })).toBeVisible();

  return account;
}

/** Fills and submits the sign-in form on the page that is already open. */
export async function fillLogin(page: Page, email: string, password: string) {
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("Your password").fill(password);
  await page.getByRole("button", { name: "Sign In" }).click();
}

export async function signIn(page: Page, account: TestAccount) {
  await page.goto("/login");
  await fillLogin(page, account.email, account.password);

  await page.waitForURL("/");
  await expect(page.getByRole("button", { name: /Sign Out/i })).toBeVisible();
}

// Creates a group via the UI and returns the group ID extracted from the URL.
export async function createTestGroup(
  page: Page,
  name: string,
  memberNames: string[]
): Promise<string> {
  await signUpAndLogin(page);
  await page.goto("/groups/new");
  await page.getByPlaceholder("e.g. Tokyo Trip, Apartment").fill(name);

  // The first name is the creator's own member; the rest are other people.
  const [selfName, ...otherNames] = memberNames;
  if (selfName) {
    await page.getByLabel("Your name in this group").fill(selfName);
  }

  const friendInputs = page.getByPlaceholder(/Friend \d+/);
  const preRendered = await friendInputs.count();

  for (let i = 0; i < otherNames.length; i++) {
    if (i >= preRendered) {
      await page.getByRole("button", { name: /Add another person/ }).click();
    }
    await friendInputs.nth(i).fill(otherNames[i]);
  }

  await page.getByRole("button", { name: "Create Group" }).click();
  await page.waitForURL((url) => extractCreatedGroupId(url.toString()) !== null);
  await expect(page.getByRole("heading", { name })).toBeVisible();

  const groupId = extractCreatedGroupId(page.url());
  if (!groupId) {
    throw new Error(`Expected a created group URL, got ${page.url()}`);
  }

  return groupId;
}

// Navigates to the add-expense form and fills in the basic fields.
// Returns without submitting so the caller can customise the split.
export async function fillExpenseBase(
  page: Page,
  groupId: string,
  opts: { description: string; amount: string; paidBy?: string }
) {
  await page.goto(`/groups/${groupId}/expenses/new`);
  await expect(page.getByRole("heading", { name: "Add Expense" })).toBeVisible();
  await page.getByPlaceholder("e.g. Dinner, Hotel, Uber").fill(opts.description);
  await page.getByPlaceholder("0.00").fill(opts.amount);
  if (opts.paidBy) {
    await page.getByRole("combobox", { name: /Paid by/i }).selectOption({ label: opts.paidBy });
  }
}

/** Turns on the group link from the owner's group page and returns it. */
export async function createGroupLink(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Create group link" }).click();
  await expect(page.getByText("Group link created.")).toBeVisible();
  return readGroupLink(page);
}

export async function readGroupLink(page: Page): Promise<string> {
  const field = page.getByRole("textbox", { name: "Group link" });
  await expect(field).toHaveValue(/^https?:\/\/[^/]+\/join\/[\w-]+\.[\w-]+$/);
  return field.inputValue();
}

/** Pass as `pick` to choose "I'm not listed" on the "Which one is you?" card. */
export const NOT_LISTED = "I'm not listed";

/**
 * Opens a group link as a signed-in account and, when `pick` is given,
 * answers "Which one is you?" with that name (or NOT_LISTED).
 */
export async function joinWithGroupLink(page: Page, link: string, pick?: string) {
  await page.goto(link);
  await page.waitForURL((url) => extractCreatedGroupId(url.toString()) !== null);
  if (pick !== undefined) {
    await pickSelfMember(page, pick);
  }
}

export function whichOneIsYouCard(page: Page) {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Which one is you?" }) });
}

/** Answers "Which one is you?" with that name (or NOT_LISTED). */
export async function pickSelfMember(page: Page, pick: string) {
  const card = whichOneIsYouCard(page);
  await card
    .getByRole("radio", pick === NOT_LISTED ? { name: /I'm not listed/ } : { name: pick, exact: true })
    .check();
  await card.getByRole("button", { name: "That's me" }).click();
  await expect(card).toHaveCount(0);
}

export function appAccessSection(page: Page) {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "App Access" }) });
}

/** The balances row marked "you". */
export function youBadgeRow(page: Page) {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Balances" }) })
    .getByText("you", { exact: true })
    .locator("xpath=..");
}

function projectBrowserContextOptions(testInfo: TestInfo): BrowserContextOptions {
  const {
    baseURL,
    deviceScaleFactor,
    hasTouch,
    isMobile,
    locale,
    timezoneId,
    userAgent,
    viewport,
  } = testInfo.project.use;

  return {
    ...(baseURL !== undefined ? { baseURL } : {}),
    ...(deviceScaleFactor !== undefined ? { deviceScaleFactor } : {}),
    ...(hasTouch !== undefined ? { hasTouch } : {}),
    ...(isMobile !== undefined ? { isMobile } : {}),
    ...(locale !== undefined ? { locale } : {}),
    ...(timezoneId !== undefined ? { timezoneId } : {}),
    ...(userAgent !== undefined ? { userAgent } : {}),
    ...(viewport !== undefined ? { viewport } : {}),
  };
}

/** A second browser context with the current project's device settings. */
export function newProjectBrowserContext(browser: Browser, testInfo: TestInfo) {
  return browser.newContext(projectBrowserContextOptions(testInfo));
}
