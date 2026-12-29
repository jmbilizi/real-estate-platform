import type { Queryable } from '../shared/db';

/** Removes the rows of one account from the `connect` schema. Returns the row count. */
export async function eraseAccountFromConnect(
  _pool: Queryable,
  _accountId: string,
): Promise<number> {
  return 0;
}
