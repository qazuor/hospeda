/**
 * HOS-3327: the conversion columns of `commercial_proposal` against a real
 * PostgreSQL. The three conversion fields are all or none, an agreement is
 * referenced at most once, and an agreement and an erasure never coexist
 * (AC-6.4, AC-7.4).
 */
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { CommercialProposalModel } from '../../src/models/commercial-proposal/commercial-proposal.model.ts';
import {
    commercialProposals,
    type InsertCommercialProposal
} from '../../src/schemas/commercial-proposal/commercial-proposal.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { agreements } from '../../src/schemas/vertical/agreement.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

const AT = new Date('2026-03-01T12:00:00.000Z');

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

/** An active agreement of a new customer: each one has at most one. */
async function seedAgreement(tx: DrizzleClient, userId: string): Promise<string> {
    const [row] = await tx
        .insert(agreements)
        .values({
            customerUserId: await seedUser(tx),
            tradeName: 'Acuerdo de prueba',
            status: 'ACTIVE',
            createdBy: userId
        })
        .returning();
    if (!row) throw new Error('agreement not inserted');
    return row.id;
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

/** Runs `write` in its own transaction and returns the constraint it broke. */
async function rejectedBy(
    write: (input: {
        tx: DrizzleClient;
        userId: string;
        proposalId: string;
        agreementId: string;
    }) => Promise<unknown>
): Promise<string | undefined> {
    let constraint: string | undefined = 'nothing was rejected';
    await withTestTransaction(async (tx) => {
        const userId = await seedUser(tx);
        const agreementId = await seedAgreement(tx, userId);
        const proposal = await seedProposal(tx, userId);
        try {
            await write({ tx, userId, proposalId: proposal.id, agreementId });
        } catch (error) {
            constraint = violatedConstraint(error);
        }
    });
    return constraint;
}

const conversion = (agreementId: string, userId: string) => ({
    agreementId,
    convertedAt: AT,
    convertedBy: userId
});

afterAll(async () => {
    await closeTestPool();
});

describe('commercial_proposal conversion (HOS-3327)', () => {
    it('rejects a conversion missing its converted_at', async () => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId, agreementId }) => {
            await tx
                .update(commercialProposals)
                .set({
                    agreementId,
                    convertedAt: null,
                    convertedBy: userId
                })
                .where(eq(commercialProposals.id, proposalId));
        });

        expect(constraint).toBe('ck_commercial_proposal_converted_complete');
    });

    it('rejects a conversion missing its converted_by', async () => {
        const constraint = await rejectedBy(async ({ tx, proposalId, agreementId }) => {
            await tx
                .update(commercialProposals)
                .set({
                    agreementId,
                    convertedAt: AT,
                    convertedBy: null
                })
                .where(eq(commercialProposals.id, proposalId));
        });

        expect(constraint).toBe('ck_commercial_proposal_converted_complete');
    });

    it('rejects a conversion missing its agreement', async () => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId }) => {
            await tx
                .update(commercialProposals)
                .set({
                    agreementId: null,
                    convertedAt: AT,
                    convertedBy: userId
                })
                .where(eq(commercialProposals.id, proposalId));
        });

        expect(constraint).toBe('ck_commercial_proposal_converted_complete');
    });

    it('rejects a second proposal converting into the same agreement', async () => {
        let constraint: string | undefined = 'nothing was rejected';
        await withTestTransaction(async (tx) => {
            const userId = await seedUser(tx);
            const agreementId = await seedAgreement(tx, userId);
            const first = await seedProposal(tx, userId, conversion(agreementId, userId));
            const second = await seedProposal(tx, userId);
            try {
                await tx
                    .update(commercialProposals)
                    .set(conversion(agreementId, userId))
                    .where(eq(commercialProposals.id, second.id));
            } catch (error) {
                constraint = violatedConstraint(error);
            }
            expect(first.agreementId).toBe(agreementId);
        });

        expect(constraint).toBe('commercial_proposal_agreement_id_unique');
    });

    it('rejects a converted proposal that is also erased', async () => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId, agreementId }) => {
            await tx
                .update(commercialProposals)
                .set({ ...conversion(agreementId, userId), erasedAt: AT })
                .where(eq(commercialProposals.id, proposalId));
        });

        expect(constraint).toBe('ck_commercial_proposal_converted_erased');
    });

    it('rejects an erased proposal that is then converted', async () => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId, agreementId }) => {
            await tx
                .update(commercialProposals)
                .set({ erasedAt: AT })
                .where(eq(commercialProposals.id, proposalId));
            await tx
                .update(commercialProposals)
                .set(conversion(agreementId, userId))
                .where(eq(commercialProposals.id, proposalId));
        });

        expect(constraint).toBe('ck_commercial_proposal_converted_erased');
    });

    it('refuses to delete an agreement a proposal was converted into', async () => {
        const constraint = await rejectedBy(async ({ tx, userId, proposalId, agreementId }) => {
            await tx
                .update(commercialProposals)
                .set(conversion(agreementId, userId))
                .where(eq(commercialProposals.id, proposalId));
            await tx.delete(agreements).where(eq(agreements.id, agreementId));
        });

        expect(constraint).toBe('commercial_proposal_agreement_id_agreement_id_fk');
    });

    it('refuses to delete the user who converted a proposal', async () => {
        const constraint = await rejectedBy(async ({ tx, proposalId, agreementId }) => {
            const converterId = await seedUser(tx);
            await tx
                .update(commercialProposals)
                .set(conversion(agreementId, converterId))
                .where(eq(commercialProposals.id, proposalId));
            await tx.delete(users).where(eq(users.id, converterId));
        });

        expect(constraint).toBe('commercial_proposal_converted_by_users_id_fk');
    });

    it('markConverted stores the conversion once and reports it did', async () => {
        await withTestTransaction(async (tx) => {
            const userId = await seedUser(tx);
            const agreementId = await seedAgreement(tx, userId);
            const otherAgreementId = await seedAgreement(tx, userId);
            const proposal = await seedProposal(tx, userId);
            const untouched = await seedProposal(tx, userId);

            const model = new CommercialProposalModel();
            const first = await model.markConverted({
                id: proposal.id,
                agreementId,
                at: AT,
                by: userId,
                tx
            });
            const second = await model.markConverted({
                id: proposal.id,
                agreementId: otherAgreementId,
                at: AT,
                by: userId,
                tx
            });

            expect(first).toBe(true);
            expect(second).toBe(false);
            const [row] = await tx
                .select()
                .from(commercialProposals)
                .where(eq(commercialProposals.id, proposal.id));
            expect(row).toMatchObject({
                agreementId,
                convertedAt: AT,
                convertedBy: userId
            });
            const [other] = await tx
                .select()
                .from(commercialProposals)
                .where(eq(commercialProposals.id, untouched.id));
            expect(other?.agreementId).toBeNull();
        });
    });
});
