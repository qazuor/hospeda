// HOS-3541: what the analytics facts of an agreement payer read from its own version.
import { eq, subscriptions } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    isAgreementChild,
    readAgreementFactLines
} from '../../../src/services/billing/facts/agreement-facts.js';
import { closeServiceTestPool } from './helpers.js';
import { seedAgreementRows, withAgreementReads } from './support/agreement-read-fixtures.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';

afterAll(closeServiceTestPool);

describe('HOS-3541 agreement facts', () => {
    it('reads the verticals and the line count of the version of that payer only', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const first = await seedCoverageUser(tx);
            const second = await seedCoverageUser(tx);
            const three = await seedAgreementRows(tx, {
                userId: first.userId,
                payerStatus: 'ACTIVE',
                lines: [
                    { vertical: VerticalEnum.VENUE },
                    { vertical: VerticalEnum.ACCOMMODATION },
                    { vertical: VerticalEnum.TOURIST }
                ]
            });
            await seedAgreementRows(tx, {
                userId: second.userId,
                paymentMethod: 'MANUAL',
                payerStatus: 'ACTIVE',
                lines: [{ vertical: VerticalEnum.EXPERIENCE }]
            });

            // Act
            const lines = await readAgreementFactLines({
                tx,
                payer: { agreementVersionId: three.versionId }
            });

            // Assert
            expect([...lines.agreementVerticals].sort()).toEqual([
                'accommodation',
                'tourist',
                'venue'
            ]);
            expect(lines.lineCount).toBe(3);
        });
    });

    it('a payer without a version answers empty instead of breaking the transaction', async () => {
        await withAgreementReads(async (tx) => {
            expect(
                await readAgreementFactLines({ tx, payer: { agreementVersionId: null } })
            ).toEqual({ agreementVerticals: [], lineCount: 0 });
        });
    });

    it('only the child is a child: not its payer, nor a separate subscription', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            const agreement = await seedAgreementRows(tx, {
                userId,
                paymentMethod: 'MANUAL',
                payerStatus: 'ACTIVE',
                lines: [{ vertical: VerticalEnum.VENUE }]
            });
            const separate = await seedCoverageSubscription(tx, {
                userId,
                vertical: VerticalEnum.ACCOMMODATION,
                ...(await seedCoveragePlanVersion(tx, VerticalEnum.ACCOMMODATION)),
                status: 'ACTIVE'
            });

            // Act
            const rows = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.userId, userId));

            // Assert
            const answers = new Map(rows.map((row) => [row.id, isAgreementChild(row)]));
            expect(answers.get(agreement.children[0]?.subscriptionId ?? '')).toBe(true);
            expect(answers.get(agreement.payerId)).toBe(false);
            expect(answers.get(separate.subscriptionId)).toBe(false);
            expect(isAgreementChild({ paymentMethod: null })).toBe(false);
        });
    });
});
