// Error handling shared by the write transactions that grant group access.

export const DATABASE_BUSY_MAX_ATTEMPTS = 10;
const DATABASE_BUSY_MAX_RETRY_DELAY_MS = 20;

/**
 * SQLITE_BUSY rejects and rolls back the whole write transaction. Retrying
 * re-enters the same guarded flow; partial writes never carry over.
 */
export async function retryWhenDatabaseBusy<T>(
  runTransaction: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await runTransaction();
    } catch (error) {
      if (
        !isDatabaseBusy(error) ||
        attempt + 1 === DATABASE_BUSY_MAX_ATTEMPTS
      ) {
        throw error;
      }
      await waitForTransactionRetry(attempt);
    }
  }
}

export function isMemberLinkUniqueConflict(error: unknown): boolean {
  if (
    typeof error !== "object" ||
    error === null ||
    !("code" in error) ||
    !("message" in error)
  ) {
    return false;
  }

  if (
    (error.code !== "SQLITE_CONSTRAINT" &&
      error.code !== "SQLITE_CONSTRAINT_UNIQUE") ||
    typeof error.message !== "string"
  ) {
    return false;
  }

  const canonicalMessage =
    "unique constraint failed: members.group_id, members.user_id";
  const codePrefixes = ["SQLITE_CONSTRAINT:", "SQLITE_CONSTRAINT_UNIQUE:"];
  let message = error.message.trim();
  const codePrefix = codePrefixes.find((prefix) =>
    message.toLowerCase().startsWith(prefix.toLowerCase()),
  );
  if (codePrefix) {
    message = message.slice(codePrefix.length).trimStart();
  }

  const sqliteErrorPrefix = "SQLite error:";
  if (message.toLowerCase().startsWith(sqliteErrorPrefix.toLowerCase())) {
    message = message.slice(sqliteErrorPrefix.length).trimStart();
  }

  return message.trim().toLowerCase() === canonicalMessage;
}

const SQLITE_BUSY_CODES = new Set([
  "SQLITE_BUSY",
  "SQLITE_BUSY_RECOVERY",
  "SQLITE_BUSY_SNAPSHOT",
  "SQLITE_BUSY_TIMEOUT",
]);
const SQLITE_BUSY_RAW_CODES = new Set([5, 261, 517, 773]);

function isDatabaseBusy(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const code = "code" in error ? error.code : undefined;
  const rawCode = "rawCode" in error ? error.rawCode : undefined;
  return (
    (typeof code === "string" && SQLITE_BUSY_CODES.has(code)) ||
    (typeof rawCode === "number" && SQLITE_BUSY_RAW_CODES.has(rawCode))
  );
}

function waitForTransactionRetry(attempt: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(
      resolve,
      Math.min(2 ** attempt, DATABASE_BUSY_MAX_RETRY_DELAY_MS),
    );
  });
}
