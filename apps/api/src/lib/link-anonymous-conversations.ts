/**
 * @file link-anonymous-conversations.ts
 * @description Gives an account the verified anonymous conversations of its email. It runs at
 * sign-up and, for an account an operator created, when its customer claims it (HOS-354):
 * before that nobody proved the mailbox.
 */

import { and, conversations, eq, getDb, isNull } from '@repo/db';
import { createLogger } from '@repo/logger';

const logger = createLogger('auth');

/**
 * Links the conversations. Never throws: neither a sign-up nor a claim may fail for this.
 *
 * @param input.userId - The account.
 * @param input.email - Its email.
 */
export async function linkAnonymousConversations(input: {
    readonly userId: string;
    readonly email: string;
}): Promise<void> {
    const { userId, email } = input;
    try {
        // Race guard: only the rows whose userId is still null.
        const linked = await getDb()
            .update(conversations)
            .set({ userId })
            .where(
                and(
                    eq(conversations.anonymousEmail, email),
                    eq(conversations.anonymousEmailVerified, true),
                    isNull(conversations.userId),
                    isNull(conversations.deletedAt)
                )
            )
            .returning({ id: conversations.id });
        if (linked.length > 0) {
            logger.info(
                { userId, linkedCount: linked.length },
                'Linked anonymous conversations to new user'
            );
        }
    } catch (err) {
        logger.error({ err, userId }, 'Failed to link anonymous conversations');
    }
}
