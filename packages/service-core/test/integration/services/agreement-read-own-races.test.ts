import { agreementModel, agreements, agreementVersions, eq } from '@repo/db';
import { AgreementsMineResponseSchema, ServiceErrorCode } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import * as evaluator from '../../../src/services/billing/agreement/evaluate-agreement-authorize';
import { readOwnAgreements } from '../../../src/services/billing/agreement/read-own-agreements.service';
import { ServiceError } from '../../../src/types';
import { agreementFixtureNow as now, seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers';
import { offered } from './support/agreement-dry-run-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());

describe('own agreement read interleavings', () => {
    it.each([
        'WITHDRAWN',
        'ENDED',
        'ACTIVE',
        'VERSION_WITHDRAWN'
    ] as const)('omits the stale card when %s commits between list and dry-run reads', async (status) => {
        const db = getServiceTestDb();
        const offer = await db.transaction((tx) => offered(tx));
        const evaluate = evaluator.evaluateAgreementAuthorize;
        // The list has already been read; a different connection commits before the dry run.
        const interleave = vi
            .spyOn(evaluator, 'evaluateAgreementAuthorize')
            .mockImplementationOnce(async (input) => {
                await db.transaction(async (writer) => {
                    if (status === 'VERSION_WITHDRAWN') {
                        await writer
                            .update(agreementVersions)
                            .set({ status: 'WITHDRAWN', closedAt: now })
                            .where(eq(agreementVersions.id, offer.versionId));
                    } else {
                        await writer
                            .update(agreements)
                            .set({
                                status,
                                ...(status === 'ACTIVE'
                                    ? {}
                                    : { endReason: 'WITHDRAWN', endedAt: now })
                            })
                            .where(eq(agreements.id, offer.agreementId));
                        if (status === 'ACTIVE') {
                            await writer
                                .update(agreementVersions)
                                .set({ status: 'ACTIVE', activatedAt: now })
                                .where(eq(agreementVersions.id, offer.versionId));
                        }
                    }
                });
                return evaluate(input);
            });
        const result = await readOwnAgreements({ userId: offer.userId, now });
        expect(interleave).toHaveBeenCalledTimes(1);
        expect(AgreementsMineResponseSchema.parse(result)).toEqual({ agreements: [] });
    });

    it('keeps the other card when the offered version disappears before the dry run', async () => {
        await withServiceTestTransaction(async (tx) => {
            const active = await seedAgreement({
                tx,
                state: 'CANCEL_SCHEDULED',
                lines: [{ vertical: 'partner' }]
            });
            await offered(tx, { userId: active.userId });
            // The model's missing-version result becomes the evaluator's real NOT_FOUND error.
            vi.spyOn(agreementModel, 'findVersionWithLines').mockResolvedValueOnce(null);
            const result = await readOwnAgreements({ tx, userId: active.userId, now });
            expect(AgreementsMineResponseSchema.parse(result)).toEqual(result);
            expect(result.agreements.map(({ agreementId }) => agreementId)).toEqual([
                active.agreementId
            ]);
        });
    });

    it.each([
        new Error('Database unavailable'),
        new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'AGREEMENT_NOT_LIVE',
            undefined,
            'AGREEMENT_NOT_LIVE'
        ),
        new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Unexpected conflict',
            undefined,
            'OTHER_CONFLICT'
        )
    ])('propagates a genuine error: $message', async (failure) => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            vi.spyOn(evaluator, 'evaluateAgreementAuthorize').mockRejectedValueOnce(failure);
            await expect(readOwnAgreements({ tx, userId: offer.userId, now })).rejects.toBe(
                failure
            );
        });
    });
});
