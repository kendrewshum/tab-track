import { defineConfig, devices, type Project } from "@playwright/test";
import path from "path";

import { legacyFriendEmail } from "./e2e/legacy-access";

const testDbPath = path.resolve(__dirname, "e2e-test.db");

const projects: Project[] = [
  {
    name: "Desktop Chrome",
    use: { ...devices["Desktop Chrome"] },
  },
  {
    name: "iPhone 14",
    use: { ...devices["iPhone 14"] },
  },
];

// E2E tests run against a dedicated SQLite file that is wiped and recreated
// before every test run (see e2e/setup-db.mjs). Tests run sequentially
// (workers: 1) because SQLite cannot safely handle concurrent writes.

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["html", { open: "never" }], ["line"]],

  use: {
    baseURL: "http://localhost:3001",
    trace: "on-first-retry",
  },

  projects,

  webServer: {
    // setup-db.mjs wipes and recreates the test DB, then the dev server
    // starts. Running setup first guarantees the DB schema exists before
    // @libsql/client initialises its connection on the first request.
    command: "node e2e/setup-db.mjs && npm run start -- -p 3001",
    url: "http://localhost:3001/api/health",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      APP_INVITE_CODE: "test-invite-code",
      AUTH_SECRET: "test-auth-secret-for-playwright",
      E2E_ALLOW_INSECURE_GROUP_INVITATION_COOKIE: "1",
      LEGACY_GROUP_ACCESS_MAP: JSON.stringify([
        {
          groupName: "Austin 2026",
          ownerEmail: "owner@example.com",
          memberEmails: projects.map((project) => legacyFriendEmail(project.name ?? "")),
        },
      ]),
      TURSO_DATABASE_URL: `file:${testDbPath}`,
    },
  },
});
