import path from "path";

// Shared by playwright.config.ts and tests that touch the database directly.
export const E2E_AUTH_SECRET = "test-auth-secret-for-playwright";
export const E2E_DATABASE_PATH = path.resolve(__dirname, "..", "e2e-test.db");
