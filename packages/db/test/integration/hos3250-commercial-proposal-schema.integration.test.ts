/**
 * HOS-3269: CHECKs, UNIQUEs and the identity number of the commercial proposal
 * tables, against a real PostgreSQL.
 */
import { createHash } from 'node:crypto';
import type { CommercialProposalContent } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
    commercialProposalDocuments,
    commercialProposals,
    commercialProposalVersions,
    type InsertCommercialProposal,
    type InsertCommercialProposalVersion
} from '../../src/schemas/commercial-proposal/commercial-proposal.dbschema.ts';
import { directEmailMessages } from '../../src/schemas/direct-email/direct_email_message.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

const AT = new Date('2026-03-01T12:00:00.000Z');

const content: CommercialProposalContent = { schemaVersion: 1, lines: [], items: [] };

/** The violated constraint, walking drizzle's `cause` chain. */
function violatedConstraint(error: unknown): string | undefined {
    let current: unknown = error;
    for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
        const { constraint, cause } = current as { constraint?: unknown; cause?: unknown };
        if (typeof constraint === 'string') return constraint;
        current = cause;
    }
    return undefined;
}

async function seedUser(tx: DrizzleClient): Promise<string> {
    const user = testData.user();
    await tx.insert(users).values(user);
    return user.id;
}

async function seedProposal(
    tx: DrizzleClient,
    userId: string,
    overrides: Partial<InsertCommercialProposal> = {}
) {
    const [row] = await tx
        .insert(commercialProposals)
        .values({ lastActivityAt: AT, createdBy: userId, ...overrides })
        .returning();
    if (!row) throw new Error('proposal not inserted');
    return row;
}

function versionValues(
    proposalId: string,
    userId: string,
    overrides: Partial<InsertCommercialProposalVersion> = {}
): InsertCommercialProposalVersion {
    return {
        proposalId,
        versionNumber: 1,
        status: 'DRAFT',
        locale: 'es',
        recipientName: 'Ana',
        recipientEmail: 'ana@example.com',
        content,
        amountMinor: 1000,
        cycle: 'monthly',
        paymentMethod: 'CARD',
        validityDays: 15,
        conditionsText: 'Conditions',
        createdBy: userId,
        ...overrides
    };
}

async function seedVersion(
    tx: DrizzleClient,
    proposalId: string,
    userId: string,
    overrides: Partial<InsertCommercialProposalVersion> = {}
) {
    const [row] = await tx
        .insert(commercialProposalVersions)
        .values(versionValues(proposalId, userId, overrides))
        .returning();
    if (!row) throw new Error('version not inserted');
    return row;
}

/** Runs `write` in its own transaction and returns the constraint it broke. */
async function rejectedBy(
    write: (input: { tx: DrizzleClient; userId: string; proposalId: string }) => Promise<unknown>
): Promise<string | undefined> {
    let constraint: string | undefined = 'nothing was rejected';
    await withTestTransaction(async (tx) => {
        const userId = await seedUser(tx);
        const proposal = await seedProposal(tx, userId);
        try {
            await write({ tx, userId, proposalId: proposal.id });
        } catch (error) {
            constraint = violatedConstraint(error);
        }
    });
    return constraint;
}

afterAll(async () => {
    await closeTestPool();
});

describe('commercial_proposal (HOS-3269)', () => {
    it('numbers proposals sequentially by itself (AC-1.1)', async () => {
        await withTestTransaction(async (tx) => {
            const userId = await seedUser(tx);

            const first = await seedProposal(tx, userId);
            const second = await seedProposal(tx, userId);

            expect(second.number).toBe(first.number + 1);
        });
    });

    it('rejects an unknown outcome', async () => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId }) => {
            const version = await seedVersion(tx, proposalId, userId);
            await tx.update(commercialProposals).set({
                outcome: 'MAYBE' as never,
                outcomeVersionId: version.id,
                outcomeAt: AT,
                outcomeBy: userId
            });
        });

        expect(constraint).toBe('ck_commercial_proposal_outcome');
    });

    it.each([
        'outcome',
        'outcomeVersionId',
        'outcomeAt',
        'outcomeBy'
    ] as const)('rejects an answer without %s', async (missing) => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId }) => {
            const version = await seedVersion(tx, proposalId, userId);
            await tx
                .update(commercialProposals)
                .set({
                    outcome: 'ACCEPTED',
                    outcomeVersionId: version.id,
                    outcomeAt: AT,
                    outcomeBy: userId,
                    [missing]: null
                })
                .where(eq(commercialProposals.id, proposalId));
        });

        expect(constraint).toBe('ck_commercial_proposal_outcome_complete');
    });

    it('rejects a note without an answer', async () => {
        const constraint = await rejectedBy(({ tx }) =>
            tx.update(commercialProposals).set({ outcomeNote: 'no' })
        );

        expect(constraint).toBe('ck_commercial_proposal_outcome_complete');
    });

    it('rejects an erased proposal that keeps its linked account', async () => {
        const constraint = await rejectedBy(({ tx, userId }) =>
            tx.update(commercialProposals).set({ erasedAt: AT, linkedUserId: userId })
        );

        expect(constraint).toBe('ck_commercial_proposal_erased');
    });
});

describe('commercial_proposal_version (HOS-3269)', () => {
    it.each([
        ['versionNumber 0', { versionNumber: 0 }, 'ck_commercial_proposal_version_number'],
        ['an unknown status', { status: 'SENT' as never }, 'ck_commercial_proposal_version_status'],
        ['amount 0', { amountMinor: 0 }, 'ck_commercial_proposal_version_amount'],
        ['another currency', { currency: 'USD' }, 'ck_commercial_proposal_version_currency'],
        ['validity 0', { validityDays: 0 }, 'ck_commercial_proposal_version_validity_days'],
        ['validity 366', { validityDays: 366 }, 'ck_commercial_proposal_version_validity_days'],
        [
            'ISSUED without its issue data',
            { status: 'ISSUED' as const },
            'ck_commercial_proposal_version_issued_complete'
        ],
        [
            'a draft with a validity date',
            { validUntil: '2026-03-16' },
            'ck_commercial_proposal_version_issued_complete'
        ]
    ])('rejects %s', async (_case, overrides, expected) => {
        const constraint = await rejectedBy(({ tx, userId, proposalId }) =>
            seedVersion(tx, proposalId, userId, overrides)
        );

        expect(constraint).toBe(expected);
    });

    it('rejects a second draft of one proposal (AC-4.2)', async () => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId }) => {
            await seedVersion(tx, proposalId, userId);
            await seedVersion(tx, proposalId, userId, { versionNumber: 2 });
        });

        expect(constraint).toBe('commercial_proposal_version_one_draft_uidx');
    });

    it('rejects a repeated version number', async () => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId }) => {
            await seedVersion(tx, proposalId, userId, {
                status: 'ISSUED',
                validUntil: '2026-03-16',
                issuedAt: AT,
                issuedBy: userId
            });
            await seedVersion(tx, proposalId, userId);
        });

        expect(constraint).toBe('commercial_proposal_version_number_unique');
    });

    it('holds an amount above 32 bits', async () => {
        await withTestTransaction(async (tx) => {
            const userId = await seedUser(tx);
            const proposal = await seedProposal(tx, userId);

            const version = await seedVersion(tx, proposal.id, userId, {
                amountMinor: 5_000_000_000
            });

            expect(version.amountMinor).toBe(5_000_000_000);
        });
    });
});

describe('commercial_proposal_document (HOS-3269)', () => {
    const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x0a, 0x5c, 0x27]);
    const sha256 = createHash('sha256').update(pdf).digest('hex');

    it('returns the stored bytes unchanged', async () => {
        await withTestTransaction(async (tx) => {
            const userId = await seedUser(tx);
            const proposal = await seedProposal(tx, userId);
            const version = await seedVersion(tx, proposal.id, userId);
            await tx
                .insert(commercialProposalDocuments)
                .values({ versionId: version.id, pdf, sha256, byteSize: pdf.length });

            const [stored] = await tx
                .select()
                .from(commercialProposalDocuments)
                .where(eq(commercialProposalDocuments.versionId, version.id));

            expect(stored?.pdf.equals(pdf)).toBe(true);
            expect(stored?.sha256).toBe(sha256);
        });
    });

    it.each([
        ['a byte size that does not match', pdf, pdf.length + 1],
        ['a file over 5 MB', Buffer.alloc(5 * 1024 * 1024 + 1), 5 * 1024 * 1024 + 1]
    ])('rejects %s', async (_case, bytes, byteSize) => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId }) => {
            const version = await seedVersion(tx, proposalId, userId);
            await tx
                .insert(commercialProposalDocuments)
                .values({ versionId: version.id, pdf: bytes, sha256, byteSize });
        });

        expect(constraint).toBe('ck_commercial_proposal_document_byte_size');
    });
});

describe('direct_email_message.commercial_proposal_version_id (HOS-3269 AC-3.6)', () => {
    const message = (userId: string, versionId: string) => ({
        subject: 'Proposal',
        bodyJson: { type: 'doc' },
        sentBy: userId,
        fromEmail: 'from@example.com',
        replyToEmail: 'reply@example.com',
        idempotencyKey: crypto.randomUUID(),
        commercialProposalVersionId: versionId
    });

    it('links a message to its version and keeps the version from being deleted', async () => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId }) => {
            const version = await seedVersion(tx, proposalId, userId);
            await tx.insert(directEmailMessages).values(message(userId, version.id));
            await tx
                .delete(commercialProposalVersions)
                .where(eq(commercialProposalVersions.id, version.id));
        });

        expect(constraint).toContain('direct_email_message_commercial_proposal_version_id');
    });

    it('rejects a version that does not exist', async () => {
        const constraint = await rejectedBy(({ tx, userId }) =>
            tx.insert(directEmailMessages).values(message(userId, crypto.randomUUID()))
        );

        expect(constraint).toContain('direct_email_message_commercial_proposal_version_id');
    });
});
