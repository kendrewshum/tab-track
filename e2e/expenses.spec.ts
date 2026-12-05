import { test, expect } from "@playwright/test";
import { createTestGroup, fillExpenseBase } from "./helpers";
import { extractCreatedGroupId } from "../src/lib/group-url";

// Tests the full expense-entry flow: form submission with all four split
// modes, correct balance display, and expense deletion.
//
// Balance math is verified end-to-end here (form → server action → DB →
// calculateBalances → UI) as a complement to the unit tests in
// src/lib/__tests__/splits.test.ts and balances.test.ts.

test.describe("Adding expenses – equal split", () => {
  test("$10 split equally between two people shows +$5 / −$5", async ({ page }) => {
    const id = await createTestGroup(page, "E2E Equal 2", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Dinner", amount: "10", paidBy: "Alice" });
    await page.getByRole("button", { name: "Add Expense" }).click();

    await expect(page).toHaveURL(`/groups/${id}`);
    await expect(page.getByText("+$5.00")).toBeVisible();
    await expect(page.getByText("-$5.00")).toBeVisible();
  });

  test("double-clicking Add Expense only creates one expense", async ({ page }) => {
    const id = await createTestGroup(page, "No Duplicates", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Dinner", amount: "10", paidBy: "Alice" });

    const submit = page.getByRole("button", { name: "Add Expense" });
    await submit.dblclick();

    await expect(page).toHaveURL(`/groups/${id}`);
    await expect(
      page
        .locator("section")
        .filter({ has: page.getByRole("heading", { name: "Expenses" }) })
        .getByText("Dinner", { exact: true })
    ).toHaveCount(1);
  });

  test("legitimate second expense create after revisiting the form is not replayed", async ({
    page,
  }) => {
    const id = await createTestGroup(page, "Fresh Tokens", ["Alice", "Bob"]);

    await fillExpenseBase(page, id, { description: "Dinner", amount: "10", paidBy: "Alice" });
    await page.getByRole("button", { name: "Add Expense" }).click();
    await expect(page).toHaveURL(`/groups/${id}`);

    await fillExpenseBase(page, id, { description: "Lunch", amount: "12", paidBy: "Bob" });
    await page.getByRole("button", { name: "Add Expense" }).click();
    await expect(page).toHaveURL(`/groups/${id}`);

    const expensesSection = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Expenses" }) });

    await expect(expensesSection.getByText("Dinner", { exact: true })).toHaveCount(1);
    await expect(expensesSection.getByText("Lunch", { exact: true })).toHaveCount(1);
  });

  test("legitimate expense create from a restored form gets a fresh token", async ({
    page,
  }) => {
    const id = await createTestGroup(page, "Back Expenses", ["Alice", "Bob"]);

    await fillExpenseBase(page, id, { description: "Dinner", amount: "10", paidBy: "Alice" });
    const firstToken = await page.locator('input[name="_submissionToken"]').inputValue();

    await page.goto(`/groups/${id}`);
    await expect(page).toHaveURL(`/groups/${id}`);

    await page.goBack();
    await expect(page).toHaveURL(`/groups/${id}/expenses/new`);
    await page.waitForFunction((token) => {
      const input = document.querySelector<HTMLInputElement>('input[name="_submissionToken"]');
      return input ? input.value !== token : false;
    }, firstToken);

    await page.getByPlaceholder("e.g. Dinner, Hotel, Uber").fill("Dinner");
    await page.getByPlaceholder("0.00").fill("10");
    await page.getByRole("combobox", { name: /Paid by/i }).selectOption({ label: "Alice" });
    await page.getByRole("button", { name: "Add Expense" }).click();
    await expect(page).toHaveURL(`/groups/${id}`);

    const expensesSection = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Expenses" }) });

    await expect(expensesSection.getByText("Dinner", { exact: true })).toHaveCount(1);
  });

  test("payer gets the higher cent when $10 splits 3 ways ($3.34 not $3.33)", async ({ page }) => {
    // Rounding rule: Alice paid → Alice owes $3.34, others $3.33 each.
    const id = await createTestGroup(page, "E2E Equal 3", ["Alice", "Bob", "Carol"]);
    await fillExpenseBase(page, id, { description: "Lunch", amount: "10", paidBy: "Alice" });
    await page.getByRole("button", { name: "Add Expense" }).click();

    // Expense card should show the per-person splits
    await expect(page.getByText("Alice: $3.34")).toBeVisible();
    await expect(page.getByText("Bob: $3.33")).toBeVisible();
    await expect(page.getByText("Carol: $3.33")).toBeVisible();
  });

  test("expense appears in the list with payer and amount", async ({ page }) => {
    const id = await createTestGroup(page, "E2E List", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Hotel", amount: "120", paidBy: "Alice" });
    await page.getByRole("button", { name: "Add Expense" }).click();

    const expensesSection = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Expenses" }) });

    await expect(expensesSection.getByText("Hotel")).toBeVisible();
    await expect(expensesSection.getByText("$120.00", { exact: true })).toBeVisible();
    await expect(expensesSection.getByText(/Paid by Alice/)).toBeVisible();
  });

  test("rejects tampered expense member IDs from another group", async ({ page }) => {
    const targetGroupId = await createTestGroup(page, "Tamper Target", ["Alice", "Bob"]);

    await page.goto("/groups/new");
    await page.getByPlaceholder("e.g. Tokyo Trip, Apartment").fill("Tamper Source");
    await page.getByLabel("Your name in this group").fill("Mallory");
    await page.getByPlaceholder("Friend 1").fill("Eve");
    await page.getByRole("button", { name: "Create Group" }).click();
    await page.waitForURL((url) => extractCreatedGroupId(url.toString()) !== null);
    const sourceGroupId = extractCreatedGroupId(page.url());
    if (!sourceGroupId) {
      throw new Error(`Expected source group URL, got ${page.url()}`);
    }

    await page.goto(`/groups/${sourceGroupId}/expenses/new`);
    await expect(page.getByRole("heading", { name: "Add Expense" })).toBeVisible();
    const otherGroupMemberId = await page
      .locator("select[name='paidById'] option")
      .first()
      .getAttribute("value");
    if (!otherGroupMemberId) {
      throw new Error("Expected to read a member ID from the source group form.");
    }

    await fillExpenseBase(page, targetGroupId, {
      description: "Injected Dinner",
      amount: "10",
      paidBy: "Alice",
    });

    await page.evaluate((memberId) => {
      const form = document.querySelector("form");
      const paidBySelect = document.querySelector<HTMLSelectElement>("select[name='paidById']");
      if (!form || !paidBySelect) {
        throw new Error("Expected expense form controls to be present.");
      }

      const option = document.createElement("option");
      option.value = memberId;
      option.textContent = "Mallory";
      paidBySelect.append(option);
      paidBySelect.value = memberId;

      form.querySelectorAll("input[name='participants']").forEach((input) => input.remove());

      const participant = document.createElement("input");
      participant.type = "hidden";
      participant.name = "participants";
      participant.value = memberId;
      form.append(participant);
    }, otherGroupMemberId);

    await page.getByRole("button", { name: "Add Expense" }).click();
    await expect(page).toHaveURL(`/groups/${targetGroupId}/expenses/new`);

    await page.goto(`/groups/${targetGroupId}`);
    await expect(page.getByText("Injected Dinner", { exact: true })).toHaveCount(0);
  });

  test("rejects crafted invalid split payloads", async ({ page }) => {
    const groupId = await createTestGroup(page, "Crafted Split", ["Alice", "Bob"]);
    await fillExpenseBase(page, groupId, {
      description: "Invalid Percentage",
      amount: "10",
      paidBy: "Alice",
    });
    await page.getByRole("button", { name: "%" }).click();
    await page.locator("input[name^='pct_']").first().fill("50");
    await page.locator("input[name^='pct_']").last().fill("50");
    await expect(page.getByRole("button", { name: "Add Expense" })).toBeEnabled();

    await page.evaluate(() => {
      const percentageInputs = document.querySelectorAll<HTMLInputElement>(
        "input[name^='pct_']"
      );
      if (percentageInputs.length !== 2) {
        throw new Error("Expected percentage split inputs to be present.");
      }
      percentageInputs.forEach((input) => {
        input.value = "45";
      });
    });

    await page.getByRole("button", { name: "Add Expense" }).click();
    await expect(page).toHaveURL(`/groups/${groupId}/expenses/new`);

    await page.goto(`/groups/${groupId}`);
    await expect(page.getByText("Invalid Percentage", { exact: true })).toHaveCount(0);
  });

  test("deleting preserves expense history while removing it from the active ledger", async ({
    page,
  }) => {
    const id = await createTestGroup(page, "E2E Delete", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Coffee", amount: "5", paidBy: "Alice" });
    await page.getByRole("button", { name: "Add Expense" }).click();

    await expect(page.getByText("+$2.50")).toBeVisible();
    await page.locator("a[title='Edit expense']").click();
    await page.waitForURL(/\/expenses\/[^/]+\/edit$/);
    const editUrl = page.url();
    await page.getByPlaceholder("e.g. Dinner, Hotel, Uber").fill("Coffee + tip");
    await page.getByPlaceholder("0.00").fill("6");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("+$3.00")).toBeVisible();

    page.on("dialog", (dialog) => dialog.accept());
    await page.locator("button[title='Delete expense']").click();

    const expensesSection = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Expenses" }) });
    await expect(expensesSection.getByText("No expenses yet")).toBeVisible();
    await expect(expensesSection.getByText("Coffee + tip", { exact: true })).toHaveCount(0);
    await expect(page.getByText("settled up", { exact: true })).toHaveCount(2);
    await expect(page.getByRole("link", { name: "Settle up" })).toHaveCount(0);

    const activitySection = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Activity" }) });
    await expect(activitySection.getByText("Expense deleted")).toBeVisible();
    await expect(activitySection.getByText("Expense edited")).toBeVisible();
    await expect(activitySection.getByText("Expense added: Coffee")).toBeVisible();

    await page.goto(editUrl);
    await expect(page.getByText("404")).toBeVisible();
  });
});

test.describe("Adding expenses – shares split", () => {
  test("2:1 shares correctly allocates twice as much to the payer", async ({ page }) => {
    // Alice (payer) has 2 shares, Bob has 1 share. Total $9.
    // Alice owes $6, Bob owes $3.
    const id = await createTestGroup(page, "E2E Shares", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Groceries", amount: "9", paidBy: "Alice" });

    await page.getByRole("button", { name: "Shares" }).click();
    // The inputs are named share_<uuid> — target by position (Alice=first, Bob=second)
    await page.locator("input[name^='share_']").first().fill("2");
    await page.locator("input[name^='share_']").last().fill("1");

    await page.getByRole("button", { name: "Add Expense" }).click();

    await expect(page.getByText("Alice: $6.00")).toBeVisible();
    await expect(page.getByText("Bob: $3.00")).toBeVisible();
    // Alice paid $9 and owes $6 → net +$3
    await expect(page.getByText("+$3.00")).toBeVisible();
  });
});

test.describe("Adding expenses – percentage split", () => {
  test("70% / 30% split produces correct amounts", async ({ page }) => {
    const id = await createTestGroup(page, "E2E Pct", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Concert", amount: "40", paidBy: "Alice" });

    await page.getByRole("button", { name: "%" }).click();
    await page.locator("input[name^='pct_']").first().fill("70");
    await page.locator("input[name^='pct_']").last().fill("30");

    await page.getByRole("button", { name: "Add Expense" }).click();

    await expect(page.getByText("Alice: $28.00")).toBeVisible();
    await expect(page.getByText("Bob: $12.00")).toBeVisible();
  });
});

test.describe("Adding expenses – exact split", () => {
  test("exact amounts are stored and displayed as entered", async ({ page }) => {
    const id = await createTestGroup(page, "E2E Exact", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Taxi", amount: "17.50", paidBy: "Alice" });

    await page.getByRole("button", { name: "Exact" }).click();
    await page.locator("input[name^='exact_']").first().fill("10");
    await page.locator("input[name^='exact_']").last().fill("7.50");

    await page.getByRole("button", { name: "Add Expense" }).click();

    await expect(page.getByText("Alice: $10.00")).toBeVisible();
    await expect(page.getByText("Bob: $7.50")).toBeVisible();
  });
});

test.describe("Editing expenses", () => {
  test("edit page pre-populates description and amount", async ({ page }) => {
    const id = await createTestGroup(page, "E2E Edit Prepop", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Original Dinner", amount: "20", paidBy: "Alice" });
    await page.getByRole("button", { name: "Add Expense" }).click();

    await page.locator("a[title='Edit expense']").click();
    await expect(page).toHaveURL(/\/expenses\/[^/]+\/edit$/);

    await expect(page.getByPlaceholder("e.g. Dinner, Hotel, Uber")).toHaveValue("Original Dinner");
    await expect(page.getByPlaceholder("0.00")).toHaveValue("20");
  });

  test("can edit description and amount, changes appear on group page", async ({ page }) => {
    const id = await createTestGroup(page, "E2E Edit Save", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Dinner", amount: "20", paidBy: "Alice" });
    await page.getByRole("button", { name: "Add Expense" }).click();

    await page.locator("a[title='Edit expense']").click();
    await page.getByPlaceholder("e.g. Dinner, Hotel, Uber").fill("Updated Dinner");
    await page.getByPlaceholder("0.00").fill("30");
    await page.getByRole("button", { name: "Save Changes" }).click();

    await expect(page).toHaveURL(`/groups/${id}`);
    const expensesSection = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Expenses" }) });

    await expect(expensesSection.getByText("Updated Dinner")).toBeVisible();
    await expect(expensesSection.getByText("$30.00", { exact: true })).toBeVisible();
  });

  test("editing amount recalculates balances", async ({ page }) => {
    const id = await createTestGroup(page, "E2E Edit Balances", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Hotel", amount: "100", paidBy: "Alice" });
    await page.getByRole("button", { name: "Add Expense" }).click();

    await expect(page.getByText("+$50.00")).toBeVisible();

    await page.locator("a[title='Edit expense']").click();
    await page.getByPlaceholder("0.00").fill("200");
    await page.getByRole("button", { name: "Save Changes" }).click();

    await expect(page.getByText("+$100.00")).toBeVisible();
  });

  test("can change the payer on an existing expense", async ({ page }) => {
    const id = await createTestGroup(page, "E2E Edit Payer", ["Alice", "Bob"]);
    await fillExpenseBase(page, id, { description: "Taxi", amount: "40", paidBy: "Alice" });
    await page.getByRole("button", { name: "Add Expense" }).click();

    await page.locator("a[title='Edit expense']").click();
    await page.getByRole("combobox", { name: /Paid by/i }).selectOption({ label: "Bob" });
    await page.getByRole("button", { name: "Save Changes" }).click();

    // Bob now paid — Bob is owed $20, Alice owes $20
    await expect(page.getByText(/Paid by Bob/)).toBeVisible();
  });
});
