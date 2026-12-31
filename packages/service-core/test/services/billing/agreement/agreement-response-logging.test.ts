import { describe, expect, it, vi } from 'vitest';

const doubles = vi.hoisted(() => ({ error: vi.fn(), failure: undefined as unknown }));
vi.mock('@repo/logger', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/logger')>();
    return {
        ...original,
        createLogger: () => ({
            error: doubles.error,
            warn: vi.fn(),
            info: vi.fn(),
            debug: vi.fn()
        })
    };
});
vi.mock('@repo/db', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/db')>();
    return { ...original, getDb: () => ({ transaction: () => Promise.reject(doubles.failure) }) };
});

import { withAgreementResponse } from '../../../../src/services/billing/agreement/agreement-customer-response';

describe('agreement response write failure', () => {
    it('logs the database cause without the email, the message or the SQL parameters', async () => {
        const driver = Object.assign(new Error('duplicate key payer@example.test'), {
            code: '23505',
            constraint: 'uq_response',
            table: 'agreement_adjustment_request',
            detail: 'Key (message)=(my private words) already exists.'
        });
        doubles.failure = Object.assign(
            new Error('Failed query: insert params: my private words', { cause: driver }),
            { params: ['my private words'] }
        );
        const agreementId = crypto.randomUUID();
        const versionId = crypto.randomUUID();

        await expect(
            withAgreementResponse(
                {
                    agreementId,
                    versionId,
                    actor: { userId: crypto.randomUUID(), impersonated: false }
                },
                async () => null
            )
        ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });

        expect(doubles.error).toHaveBeenCalledWith(
            {
                agreementId,
                versionId,
                errorName: 'Error',
                sqlstate: '23505',
                constraint: 'uq_response',
                table: 'agreement_adjustment_request'
            },
            'Agreement response could not be saved'
        );
        expect(JSON.stringify(doubles.error.mock.calls)).not.toMatch(/private words|@|insert/);
    });
});
