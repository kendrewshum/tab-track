// The legacy access map grants the seeded "Austin 2026" group by exact email.
// Each Playwright project shares one test database, so each gets its own
// mapped address; otherwise the second project would sign up an email the
// first one already registered.
export function legacyFriendEmail(projectName: string): string {
  const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `friend-${slug}@example.com`;
}
