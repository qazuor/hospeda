import { createHash, randomBytes } from 'node:crypto';
import { agreementLinks } from '@repo/db';
import {
    AgreementAuthorizeBlockReasonSchema,
    AgreementLinkResolveResponseSchema
} from '@repo/schemas';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import * as evaluation from '../../../src/services/billing/agreement/evaluate-agreement-authorize';
import { resolveAgreementLink } from '../../../src/services/billing/agreement/resolve-agreement-link.service';
import { agreementFixtureNow as now } from './agreement-fixtures';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import { offered } from './support/agreement-dry-run-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());

it('AC-4.12 returns identical offered terms for every private blocking reason', async () => {
    const db = getServiceTestDb();
    const offer = await db.transaction((tx) => offered(tx));
    const token = randomBytes(32).toString('base64url');
    await db.insert(agreementLinks).values({
        tokenHash: createHash('sha256').update(token).digest('hex'),
        customerUserId: offer.userId,
        agreementVersionId: offer.versionId,
        expiresAt: new Date(now.getTime() + 86_400_000),
        locale: 'es',
        createdBy: offer.userId
    });
    const summary = await resolveAgreementLink({ token, now });
    expect(summary.state).toBe('AUTHORIZABLE');
    const evaluate = vi.spyOn(evaluation, 'evaluateAgreementAuthorize');
    for (const reason of AgreementAuthorizeBlockReasonSchema.options) {
        evaluate.mockResolvedValue({
            allowed: false,
            reason,
            previousAgreementId: crypto.randomUUID(),
            availableAfter: now.toISOString(),
            blockingVerticals: ['tourist'],
            blocking: [
                {
                    id: crypto.randomUUID(),
                    vertical: 'tourist',
                    kind: 'SUBSCRIPTION',
                    status: 'ACTIVE',
                    paymentMethod: 'CARD'
                }
            ]
        });
        const result = await resolveAgreementLink({ token, now });
        expect(evaluate).toHaveBeenLastCalledWith(
            expect.objectContaining({
                agreementId: offer.agreementId,
                versionId: offer.versionId
            })
        );
        expect(result).toEqual({ ...summary, state: 'BLOCKED' });
        expect(AgreementLinkResolveResponseSchema.parse(result)).toEqual(result);
    }
});
