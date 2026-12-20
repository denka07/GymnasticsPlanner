/**
 * An error the person can fix, such as a name that is already taken. `key` is
 * a key in the `Errors` namespace of messages/sv.json. Server actions turn it
 * into an ActionResult instead of failing.
 */
export class UserError extends Error {
  constructor(readonly key: string) {
    super(key);
    this.name = "UserError";
  }
}

/**
 * The Postgres error code (SQLSTATE) of a database error, looking through
 * the causes drizzle wraps it in; null for any other error.
 */
export function databaseErrorCode(error: unknown): string | null {
  for (let e: unknown = error; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
      return code;
    }
  }
  return null;
}
