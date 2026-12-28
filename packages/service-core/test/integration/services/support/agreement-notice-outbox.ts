import { type DrizzleClient, emailOutbox, eq } from '@repo/db';

/** Every mail queued to one account, whatever its template, in enqueue-independent order. */
export async function readMailsTo(tx: DrizzleClient, userId: string) {
    const rows = await tx.select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId));
    return rows
        .map(({ template, recipientEmail, payload, dedupKey }) => ({
            template,
            recipientEmail,
            payload: payload as Record<string, unknown>,
            dedupKey
        }))
        .sort((left, right) => left.dedupKey.localeCompare(right.dedupKey));
}
