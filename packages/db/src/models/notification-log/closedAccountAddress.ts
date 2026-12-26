/**
 * How the mail log keeps a bounce of a closed account without its address (HOS-4494).
 *
 * @module models/notification-log/closedAccountAddress
 */

import { sql } from 'drizzle-orm';
import type { DrizzleClient } from '../../types.ts';

/**
 * Status and type of the mark a closing account leaves when its address never bounced
 * (HOS-4494). It carries the fingerprint only, and suppresses nothing: it tells a bounce
 * that arrives after the closure not to write the address. Retention purges it like any
 * other row, long after the mails queued before the closure are gone.
 */
export const CLOSED_ACCOUNT_LOG_MARK = 'account_closed';

/** `metadata` keys that never carry the address, kept on the bounce of a closed account. */
export const ADDRESS_FREE_METADATA_KEYS = [
    'source',
    'kind',
    'provider',
    'messageId',
    'outboxId',
    'emailClass',
    'attempt'
] as const;

/**
 * Makes the closure of an account and the record of a bounce of its address wait for each
 * other, until the transaction ends.
 *
 * @param input.tx - The transaction that holds the lock.
 * @param input.recipientFingerprint - Fingerprint of the address.
 */
export const lockFingerprint = async ({
    tx,
    recipientFingerprint
}: {
    readonly tx: DrizzleClient;
    readonly recipientFingerprint: string;
}): Promise<void> => {
    await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`bounced-address:${recipientFingerprint}`}, 0))`
    );
};

/**
 * The same `bounced` row with the fingerprint in place of all that can carry the address.
 *
 * @param input.values - The row as it would be written for an open account.
 * @param input.recipientFingerprint - Fingerprint of its address.
 * @returns The row to write.
 */
export const withoutAddress = <
    T extends { readonly type: string; readonly metadata: Record<string, unknown> }
>({
    values,
    recipientFingerprint
}: {
    readonly values: T;
    readonly recipientFingerprint: string | undefined;
}) => {
    const kept: ReadonlySet<string> = new Set(ADDRESS_FREE_METADATA_KEYS);
    return {
        ...values,
        recipient: '',
        recipientFingerprint,
        subject: values.type,
        errorMessage: null,
        metadata: Object.fromEntries(
            Object.entries(values.metadata).filter(([key]) => kept.has(key))
        )
    };
};
