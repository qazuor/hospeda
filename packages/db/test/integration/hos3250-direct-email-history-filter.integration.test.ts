/**
 * HOS-3316: commercial proposal emails are absent from the direct email history
 * (list, total and detail), and still visible to the idempotency lookup (AC-3.6).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { DirectEmailMessageModel } from '../../src/models/direct-email/directEmailMessage.model.ts';
import {
    commercialProposals,
    commercialProposalVersions
} from '../../src/schemas/commercial-proposal/commercial-proposal.dbschema.ts';
import { directEmailMessages } from '../../src/schemas/direct-email/direct_email_message.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

const model = new DirectEmailMessageModel();

async function seed(tx: DrizzleClient) {
    const user = testData.user();
    await tx.insert(users).values(user);
    const [proposal] = await tx
        .insert(commercialProposals)
        .values({ lastActivityAt: new Date('2026-03-01T12:00:00Z'), createdBy: user.id })
        .returning();
    const [version] = await tx
        .insert(commercialProposalVersions)
        .values({
            proposalId: proposal?.id as string,
            versionNumber: 1,
            status: 'DRAFT',
            locale: 'es',
            recipientName: 'Ana',
            recipientEmail: 'ana@example.com',
            content: { schemaVersion: 1, lines: [], items: [] },
            amountMinor: 1000,
            cycle: 'monthly',
            paymentMethod: 'CARD',
            validityDays: 15,
            conditionsText: 'Conditions',
            createdBy: user.id
        })
        .returning();

    const message = (subject: string, commercialProposalVersionId: string | null) => ({
        subject,
        bodyJson: { type: 'doc', content: [] },
        sentBy: user.id,
        fromEmail: 'comercial@example.com',
        replyToEmail: 'staff@example.com',
        idempotencyKey: randomUUID(),
        commercialProposalVersionId
    });
    const [direct] = await tx
        .insert(directEmailMessages)
        .values(message('Alianza HOS3316', null))
        .returning();
    const [proposalEmail] = await tx
        .insert(directEmailMessages)
        .values(message('Propuesta HOS3316', version?.id as string))
        .returning();
    if (!direct || !proposalEmail) throw new Error('messages not inserted');
    return { direct, proposalEmail };
}

afterAll(async () => {
    await closeTestPool();
});

describe('direct email history without proposal emails (HOS-3316)', () => {
    it.each([
        ['without a search', undefined],
        ['with a search both subjects match', 'HOS3316']
    ])('lists and counts only direct emails %s', async (_name, search) => {
        await withTestTransaction(async (tx) => {
            const before = await model.findPageWithRecipientCount({ page: 1, pageSize: 100 }, tx);
            const { direct } = await seed(tx);

            const page = await model.findPageWithRecipientCount(
                { page: 1, pageSize: 100, ...(search ? { search } : {}) },
                tx
            );

            const ids = page.items.map((item) => item.id);
            expect(ids).toContain(direct.id);
            expect(page.total).toBe(search ? 1 : before.total + 1);
            expect(page.items).toHaveLength(page.total);
        });
    });

    it('never puts the proposal link in a row', async () => {
        await withTestTransaction(async (tx) => {
            const { direct } = await seed(tx);

            const page = await model.findPageWithRecipientCount(
                { page: 1, pageSize: 10, search: 'HOS3316' },
                tx
            );
            const detail = await model.findMessageById(direct.id, tx);

            expect(page.items[0]).not.toHaveProperty('commercialProposalVersionId');
            expect(detail).not.toHaveProperty('commercialProposalVersionId');
            expect(detail).toMatchObject({ id: direct.id, subject: 'Alianza HOS3316' });
        });
    });

    it('answers null for a proposal email by id', async () => {
        await withTestTransaction(async (tx) => {
            const { proposalEmail } = await seed(tx);

            expect(await model.findMessageById(proposalEmail.id, tx)).toBeNull();
        });
    });

    it('still finds a proposal email by its idempotency key', async () => {
        await withTestTransaction(async (tx) => {
            const { proposalEmail } = await seed(tx);

            const found = await model.findByIdempotencyKey(proposalEmail.idempotencyKey, tx);

            expect(found?.id).toBe(proposalEmail.id);
        });
    });
});
