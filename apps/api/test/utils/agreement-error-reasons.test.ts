/**
 * HOS-3369: agreement error reasons publish their `error.details` outside debug mode.
 *
 * `handleRouteError` strips `error.details` unless `HOSPEDA_API_DEBUG_ERRORS` is on, except
 * for a closed list of codes and reasons. Every agreement reason the spec promises details
 * for (`AGREEMENT_ALREADY_OFFERED`, `AGREEMENT_VERSION_NOT_OFFERED`, ...) must be in that
 * list, matched by reason, never by code.
 *
 * @module test/utils/agreement-error-reasons
 */

import type { Context } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/utils/logger', () => ({
    apiLogger: {
        warn: vi.fn(),
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn()
    }
}));

vi.mock('../../src/utils/env', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/utils/env')>()),
    env: {
        NODE_ENV: 'test',
        HOSPEDA_API_DEBUG_ERRORS: false
    },
    validateApiEnv: vi.fn()
}));

import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import { AGREEMENT_REASONS_WITH_PUBLIC_DETAILS } from '../../src/utils/agreement-error-reasons';
import { handleRouteError } from '../../src/utils/response-helpers';

type JsonCall = { body: unknown; status: number | undefined };

const createMockContext = (): { ctx: Context; calls: JsonCall[] } => {
    const calls: JsonCall[] = [];
    const ctx = {
        req: { method: 'GET', path: '/test' },
        get: (key: string) => (key === 'requestId' ? 'req-test-1' : undefined),
        json: (body: unknown, status?: number) => {
            calls.push({ body, status });
            return { body, status } as unknown as Response;
        }
    } as unknown as Context;
    return { ctx, calls };
};

const detailsOf = (calls: JsonCall[]): unknown => {
    const body = calls[0]?.body as { error?: { details?: unknown } };
    return body?.error?.details;
};

describe('agreement error reasons publish their details', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    // A literal list, on purpose: a test that iterates the very Set it asserts would be a
    // tautology (HOS-3369). Deleting a reason from the source must fail this test.
    const REASONS: readonly string[] = [
        'AGREEMENT_LINK_NO_LONGER_VALID',
        'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
        'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
        'AGREEMENT_CHILD_ACT_ON_PAYER',
        'AGREEMENT_ALREADY_OFFERED',
        'AGREEMENT_ALREADY_LIVE',
        'AGREEMENT_END_MODE_NOT_AVAILABLE',
        'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
        'AGREEMENT_VERSION_NOT_OFFERED',
        'AGREEMENT_PREVIOUS_NOT_ENDED',
        'AGREEMENT_TOURIST_VIP_REDUNDANT',
        'AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED',
        'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE',
        'AGREEMENT_CUSTOMER_EXISTS'
    ];

    it('is exactly the closed list of fourteen reasons', () => {
        expect([...AGREEMENT_REASONS_WITH_PUBLIC_DETAILS].sort()).toEqual([...REASONS].sort());
    });

    const CASES: readonly {
        readonly reason: string;
        readonly details: Record<string, unknown>;
    }[] = [
        { reason: 'AGREEMENT_LINK_NO_LONGER_VALID', details: { cause: 'EXPIRED' } },
        { reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION', details: { blocking: [] } },
        { reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT', details: { blocking: [] } },
        {
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: '11111111-1111-4111-8111-111111111111' }
        },
        {
            reason: 'AGREEMENT_ALREADY_OFFERED',
            details: { existingAgreementId: '22222222-2222-4222-8222-222222222222' }
        },
        {
            reason: 'AGREEMENT_ALREADY_LIVE',
            details: { existingAgreementId: '33333333-3333-4333-8333-333333333333' }
        },
        { reason: 'AGREEMENT_END_MODE_NOT_AVAILABLE', details: { allowedModes: [] } },
        {
            reason: 'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
            details: { versionId: '44444444-4444-4444-8444-444444444444' }
        },
        {
            reason: 'AGREEMENT_VERSION_NOT_OFFERED',
            details: { offeredVersionId: '55555555-5555-4555-8555-555555555555' }
        },
        {
            reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
            details: { previousAgreementId: '66666666-6666-4666-8666-666666666666' }
        },
        {
            reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT',
            details: { inheritingSubscriptionId: '77777777-7777-4777-8777-777777777777' }
        },
        {
            reason: 'AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED',
            details: { providerAmountMinor: 100000 }
        },
        {
            reason: 'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE',
            details: { addonVersionId: '88888888-8888-4888-8888-888888888888', why: 'NOT_IN_PLAN' }
        },
        {
            reason: 'AGREEMENT_CUSTOMER_EXISTS',
            details: { userId: '99999999-9999-4999-8999-999999999999' }
        }
    ];

    it.each(CASES)('publishes details for $reason with debug errors off', ({ reason, details }) => {
        const { ctx, calls } = createMockContext();
        const error = new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Agreement refusal',
            details,
            reason
        );

        handleRouteError(error, ctx);

        expect(calls[0]?.status).toBe(409);
        expect(detailsOf(calls)).toEqual(details);
    });

    it('publishes details.offeredVersionId even when null', () => {
        const { ctx, calls } = createMockContext();
        const error = new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Version no longer offered',
            { offeredVersionId: null },
            'AGREEMENT_VERSION_NOT_OFFERED'
        );

        handleRouteError(error, ctx);

        expect(calls[0]?.status).toBe(409);
        expect(detailsOf(calls)).toEqual({ offeredVersionId: null });
    });

    it('keeps details debug-only for a reason outside the closed list', () => {
        const { ctx, calls } = createMockContext();
        const error = new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Some other conflict',
            { secret: 'must-not-leak' },
            'SOME_UNRELATED_REASON'
        );

        handleRouteError(error, ctx);

        expect(calls[0]?.status).toBe(409);
        expect(detailsOf(calls)).toBeUndefined();
    });
});
