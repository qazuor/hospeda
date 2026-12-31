import { randomUUID } from 'node:crypto';
import { DirectEmailRecipientStatusEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { directEmailMessages } from '../../../src/schemas/direct-email/direct_email_message.dbschema';
import {
    directEmailGroupAttempts,
    directEmailRecipients
} from '../../../src/schemas/direct-email/direct_email_recipient.dbschema';
import { users } from '../../../src/schemas/user/user.dbschema';
import { closeTestPool, testData, withTestTransaction } from '../../integration/helpers';

afterAll(closeTestPool);

function message({ userId }: { readonly userId: string }) {
    return {
        sentBy: userId,
        subject: 'Test email',
        bodyJson: {},
        fromEmail: 'sender@example.test',
        replyToEmail: 'reply@example.test',
        idempotencyKey: randomUUID()
    };
}

const audience = { segmentKey: 'trial_ending_soon', groupStatus: 'queued' } as const;

describe('group direct email migration', () => {
    it('allows only one active group across segments and states', async () => {
        await withTestTransaction(async (tx) => {
            const user = testData.user();
            await tx.insert(users).values(user);
            await tx
                .insert(directEmailMessages)
                .values({ ...message({ userId: user.id }), ...audience });
            await tx
                .insert(directEmailMessages)
                .values({ ...message({ userId: user.id }), ...audience, groupStatus: 'done' });
            await expect(
                tx.insert(directEmailMessages).values({
                    ...message({ userId: user.id }),
                    segmentKey: 'venue_published',
                    groupStatus: 'sending'
                })
            ).rejects.toMatchObject({
                cause: { code: '23505', constraint: 'direct_email_message_active_group_uidx' }
            });
        });
    });

    it('prevents duplicate email within a message', async () => {
        await withTestTransaction(async (tx) => {
            const user = testData.user();
            await tx.insert(users).values(user);
            const [row] = await tx
                .insert(directEmailMessages)
                .values(message({ userId: user.id }))
                .returning();
            if (!row) throw new Error('Missing message');
            const input = {
                messageId: row.id,
                email: 'recipient@example.test',
                status: DirectEmailRecipientStatusEnum.SENT
            };
            await tx.insert(directEmailRecipients).values({ ...input, optOutToken: randomUUID() });
            await expect(
                tx.insert(directEmailRecipients).values({ ...input, optOutToken: randomUUID() })
            ).rejects.toMatchObject({
                cause: { code: '23505', constraint: 'direct_email_recipient_message_email_uidx' }
            });
        });
    });

    it('records multiple attempts for one recipient, including an unresolved attempt', async () => {
        await withTestTransaction(async (tx) => {
            const user = testData.user();
            await tx.insert(users).values(user);
            const [row] = await tx
                .insert(directEmailMessages)
                .values({ ...message({ userId: user.id }), ...audience })
                .returning();
            if (!row) throw new Error('Missing message');
            const [recipient] = await tx
                .insert(directEmailRecipients)
                .values({
                    messageId: row.id,
                    email: 'recipient@example.test',
                    optOutToken: randomUUID(),
                    status: DirectEmailRecipientStatusEnum.SENDING
                })
                .returning();
            if (!recipient) throw new Error('Missing recipient');
            const attempt = {
                messageId: row.id,
                recipientId: recipient.id,
                attemptedAt: new Date()
            };
            const rows = await tx
                .insert(directEmailGroupAttempts)
                .values([{ ...attempt, outcome: 'rate_limited' }, attempt])
                .returning();
            expect(new Set(rows.map(({ id: attemptId }) => attemptId)).size).toBe(2);
            expect(rows.map(({ outcome }) => outcome)).toEqual(['rate_limited', null]);
        });
    });

    it('still stores a normal email without group metadata', async () => {
        await withTestTransaction(async (tx) => {
            const user = testData.user();
            await tx.insert(users).values(user);
            const [row] = await tx
                .insert(directEmailMessages)
                .values(message({ userId: user.id }))
                .returning();
            expect(row).toMatchObject({
                segmentKey: null,
                groupStatus: null,
                audienceTotal: null,
                finishedAt: null
            });
        });
    });
});
