/**
 * HOS-3835 (AC-F7b-16.8): how a group send goes and who got it, read from real PostgreSQL.
 */
import type { DirectEmailGroupRecipientStatus } from '@repo/schemas';
import {
    DirectEmailGroupProgressSchema,
    DirectEmailGroupRecipientSchema,
    DirectEmailGroupRecipientStatusSchema,
    DirectEmailRecipientStatusEnum
} from '@repo/schemas';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { DirectEmailRecipientModel } from '../../src/models/direct-email/directEmailRecipient.model.ts';
import { directEmailMessages } from '../../src/schemas/direct-email/direct_email_message.dbschema.ts';
import { directEmailRecipients } from '../../src/schemas/direct-email/direct_email_recipient.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { createGroupSend } from './direct-email-group.fixtures.ts';
import { closeTestPool, getTestDb } from './helpers.ts';

const db = getTestDb();
const model = new DirectEmailRecipientModel();

/** People per stored status; the two in `sending` differ in `failure_kind`. */
const PEOPLE = [
    ['sent', null],
    ['sent', null],
    ['failed', 'rejected'],
    ['suppressed', null],
    ['delivered', null],
    ['opened', null],
    ['bounced', null],
    ['pending', null],
    ['not_sent', null],
    ['sending', null],
    ['sending', 'uncertain']
] as const;

beforeEach(async () => {
    setDb(db);
    await db.delete(directEmailMessages);
});
afterAll(async () => {
    await db.delete(directEmailMessages);
    await closeTestPool();
});

/** A send with one person per entry of {@link PEOPLE}, `p00` to `p10`. */
async function send(groupStatus: 'queued' | 'sending' | 'done' | 'stopped'): Promise<string> {
    const messageId = await createGroupSend({ people: 0 });
    await db
        .update(directEmailMessages)
        .set({ groupStatus, audienceTotal: PEOPLE.length })
        .where(eq(directEmailMessages.id, messageId));
    // Stored backwards: the page must sort them.
    await db.insert(directEmailRecipients).values(
        PEOPLE.map(([status, failureKind], i) => ({
            messageId,
            email: `p${String(i).padStart(2, '0')}@example.test`,
            optOutToken: `token-${crypto.randomUUID()}`,
            status,
            failureKind
        })).reverse()
    );
    return messageId;
}

/** The same message as if its addresses had been typed by hand. */
async function typedByHand(): Promise<string> {
    const messageId = await send('done');
    await db
        .update(directEmailMessages)
        .set({ groupStatus: null, segmentKey: null, audienceTotal: null })
        .where(eq(directEmailMessages.id, messageId));
    return messageId;
}

describe('findGroupProgress', () => {
    it.each([
        ['queued', { sending: 1, uncertain: 1 }],
        ['sending', { sending: 1, uncertain: 1 }],
        ['done', { sending: 0, uncertain: 2 }],
        ['stopped', { sending: 0, uncertain: 2 }]
    ] as const)('adds up to the audience of a send that is %s', async (groupStatus, split) => {
        const messageId = await send(groupStatus);

        const progress = await model.findGroupProgress({ messageId });

        expect(progress).toEqual({
            groupStatus,
            stopReason: null,
            segment: 'venue_published',
            total: 11,
            counts: {
                sent: 2,
                failed: 1,
                suppressed: 1,
                delivered: 1,
                opened: 1,
                bounced: 1,
                pending: 1,
                not_sent: 1,
                ...split
            },
            finishedAt: null
        });
        expect(DirectEmailGroupProgressSchema.safeParse(progress).success).toBe(true);
        const sum = Object.values(progress?.counts ?? {}).reduce((total, n) => total + n, 0);
        expect(sum).toBe(progress?.total);
    });

    it('says why and when a send stopped', async () => {
        const messageId = await send('stopped');
        const finishedAt = new Date('2026-12-20T12:00:00.000Z');
        await db
            .update(directEmailMessages)
            .set({ stopReason: 'provider_errors', finishedAt })
            .where(eq(directEmailMessages.id, messageId));

        expect(await model.findGroupProgress({ messageId })).toMatchObject({
            stopReason: 'provider_errors',
            finishedAt
        });
    });

    it('does not mix the people of another send', async () => {
        await send('done');
        const messageId = await createGroupSend({ people: 2 });
        const progress = await model.findGroupProgress({ messageId });
        expect(progress).toMatchObject({ total: 2, counts: { pending: 2, sent: 0 } });
    });

    it('finds nothing for a typed email or an unknown id', async () => {
        expect(await model.findGroupProgress({ messageId: await typedByHand() })).toBeNull();
        expect(await model.findGroupProgress({ messageId: crypto.randomUUID() })).toBeNull();
    });
});

describe('findGroupPage', () => {
    it('walks everybody once, in address order, without the token', async () => {
        const messageId = await send('sending');
        const emails: string[] = [];
        for (const page of [1, 2, 3]) {
            const found = await model.findGroupPage({ messageId, page, pageSize: 5 });
            expect(found?.total).toBe(11);
            for (const item of found?.items ?? []) {
                expect(DirectEmailGroupRecipientSchema.strict().safeParse(item).success).toBe(true);
                expect(JSON.stringify(item)).not.toContain('token');
                emails.push(item.email);
            }
        }
        expect(emails).toEqual(PEOPLE.map((_, i) => `p${String(i).padStart(2, '0')}@example.test`));
    });

    it('sorts by address however PostgreSQL reads the rows', async () => {
        const messageId = await send('sending');
        const found = await db.transaction(async (tx) => {
            // The index on message and address gives them sorted by chance: do not use it.
            await tx.execute(sql`SET LOCAL enable_indexscan = off`);
            await tx.execute(sql`SET LOCAL enable_bitmapscan = off`);
            return model.findGroupPage({
                messageId,
                page: 1,
                pageSize: 2,
                tx: tx as DrizzleClient
            });
        });
        expect(found?.items.map(({ email }) => email)).toEqual([
            'p00@example.test',
            'p01@example.test'
        ]);
    });

    it.each([
        'sending',
        'stopped'
    ] as const)('filters by each result as the progress of a send that is %s counts it', async (groupStatus) => {
        const messageId = await send(groupStatus);
        const progress = await model.findGroupProgress({ messageId });
        for (const status of DirectEmailGroupRecipientStatusSchema.options) {
            const found = await model.findGroupPage({
                messageId,
                page: 1,
                pageSize: 100,
                status
            });
            const expected = progress?.counts[status] ?? -1;
            expect(found?.total).toBe(expected);
            expect(
                found?.items.map((item): DirectEmailGroupRecipientStatus => item.status)
            ).toEqual(Array.from({ length: expected }, () => status));
        }
    });

    it('tells an empty page from a message that is not a group send', async () => {
        const page = { page: 1, pageSize: 5 };
        const typed = await typedByHand();
        const messageId = await createGroupSend({ people: 1 });

        expect(
            await model.findGroupPage({
                messageId,
                ...page,
                status: DirectEmailRecipientStatusEnum.SENT
            })
        ).toEqual({
            items: [],
            total: 0
        });
        expect(await model.findGroupPage({ messageId: typed, ...page })).toBeNull();
        expect(await model.findGroupPage({ messageId: crypto.randomUUID(), ...page })).toBeNull();
    });
});
