import { type DrizzleClient, eq, users } from '@repo/db';

/**
 * Locks the customer's `users` row, the first level of the agreement lock order. The acts that
 * decide who covers a vertical (a permanent grant, the authorization or the offer of an
 * agreement) take it before any other lock, so each one reads what the other already wrote.
 *
 * `FOR NO KEY UPDATE` on purpose: two of them still conflict, while the `KEY SHARE` a foreign key
 * takes on the user when another table inserts does not wait.
 *
 * @param input.tx - The act's transaction, which holds the lock until it ends
 * @param input.userId - The customer
 */
export async function lockCustomerRow(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
}): Promise<void> {
    await input.tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, input.userId))
        .for('no key update');
}
