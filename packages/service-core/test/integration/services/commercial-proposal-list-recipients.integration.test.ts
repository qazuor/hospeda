/**
 * HOS-3291 against a real database: a proposal is one row and counts once even
 * when its last email has several recipients, and the send status shown is the
 * one of the proposal's recipient.
 */
import { type DrizzleClient, directEmailRecipients } from '@repo/db';
import { DirectEmailRecipientStatusEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    ACTOR,
    LAST_SECOND,
    listAll,
    seedMessage,
    seedProposal,
    seedUser
} from './commercial-proposal-list.fixtures.js';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.js';

beforeAll(() => {
    getServiceTestDb();
});

afterAll(closeServiceTestPool);

interface RecipientSeed {
    readonly email: string;
    readonly status: DirectEmailRecipientStatusEnum;
    readonly sentAt?: string;
    readonly id?: string;
}

const { FAILED, SENT } = DirectEmailRecipientStatusEnum;

/** A proposal for `persona@example.com` whose only email has these recipients. */
async function seedSent(tx: DrizzleClient, recipients: readonly RecipientSeed[]) {
    const userId = await seedUser(tx);
    const seeded = await seedProposal(tx, userId, { versions: [{ validUntil: '2026-03-16' }] });
    const messageId = await seedMessage(
        tx,
        userId,
        seeded.versionIds[0] as string,
        '2026-03-02T10:00:00.000Z'
    );
    for (const { sentAt, ...recipient } of recipients) {
        await tx.insert(directEmailRecipients).values({
            ...recipient,
            messageId,
            optOutToken: crypto.randomUUID(),
            sentAt: sentAt === undefined ? null : new Date(sentAt)
        });
    }
    return seeded;
}

describe('commercial proposal list - several recipients', () => {
    it('gives one row and one count per proposal on every page', async () => {
        await withServiceTestTransaction(async (tx) => {
            const two: readonly RecipientSeed[] = [
                { email: 'persona@example.com', status: SENT },
                { email: 'second@example.com', status: SENT }
            ];
            const older = await seedSent(tx, two);
            const newer = await seedSent(tx, two);
            const pageOf = async (page: number, pageSize: number) => {
                const found = await listAll(tx, LAST_SECOND, { actor: ACTOR, page, pageSize });
                return [found.items.map((item) => item.id), found.total];
            };

            expect(await pageOf(1, 10)).toEqual([[newer.id, older.id], 2]);
            expect(await pageOf(1, 1)).toEqual([[newer.id], 2]);
            expect(await pageOf(2, 1)).toEqual([[older.id], 2]);
            expect(await pageOf(3, 1)).toEqual([[], 2]);
        });
    });

    const proposalRecipient: RecipientSeed = {
        email: 'persona@example.com',
        status: FAILED,
        sentAt: '2026-03-02T10:00:00.000Z'
    };
    const laterStranger: RecipientSeed = {
        email: 'second@example.com',
        status: SENT,
        sentAt: '2026-03-02T11:00:00.000Z'
    };
    const earlierStranger: RecipientSeed = {
        email: 'first@example.com',
        status: FAILED,
        sentAt: '2026-03-02T10:00:00.000Z'
    };
    const neverSent: RecipientSeed = { email: 'third@example.com', status: FAILED };
    const lowId: RecipientSeed = {
        email: 'low@example.com',
        status: FAILED,
        id: '00000000-0000-4000-8000-000000000001'
    };
    const highId: RecipientSeed = {
        email: 'high@example.com',
        status: SENT,
        id: 'ffffffff-ffff-4fff-8fff-ffffffffffff'
    };

    it.each([
        ['the proposal recipient over a later one', [proposalRecipient, laterStranger], 'failed'],
        ['the proposal recipient inserted last', [laterStranger, proposalRecipient], 'failed'],
        ['else the latest sent', [earlierStranger, laterStranger], 'sent'],
        ['else the latest sent, inserted first', [laterStranger, earlierStranger], 'sent'],
        ['else a sent one over one never sent', [neverSent, laterStranger], 'sent'],
        ['else, on a tie, the highest id', [lowId, highId], 'sent'],
        ['else, on a tie, the highest id inserted first', [highId, lowId], 'sent']
    ])('shows the send status of %s', async (_name, recipients, expected) => {
        await withServiceTestTransaction(async (tx) => {
            await seedSent(tx, recipients);

            const page = await listAll(tx, LAST_SECOND, { actor: ACTOR });

            expect(page.items.map((item) => item.lastSendStatus)).toEqual([expected]);
        });
    });
});
