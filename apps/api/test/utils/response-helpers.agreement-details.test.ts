import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import type { Context } from 'hono';
import { expect, it, vi } from 'vitest';
import { handleRouteError } from '../../src/utils/response-helpers';

vi.mock('../../src/utils/logger', () => ({
    apiLogger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));
vi.mock('../../src/utils/env', () => ({
    env: { NODE_ENV: 'production', HOSPEDA_API_DEBUG_ERRORS: false },
    validateApiEnv: vi.fn()
}));

// Agreement details are gated by the reason, never by the code (spec "Where the reason lives",
// minor 6; HOS-3369). A reason outside the closed list still publishes nothing.
it('publishes agreement details by reason, not by code, with debug disabled', () => {
    for (const [code, reason, published, status] of [
        [ServiceErrorCode.ALREADY_EXISTS, 'AGREEMENT_CHILD_ACT_ON_PAYER', true, 409],
        [ServiceErrorCode.ALREADY_EXISTS, 'AGREEMENT_MANAGED', false, 409],
        [ServiceErrorCode.NOT_FOUND, 'AGREEMENT_CHILD_ACT_ON_PAYER', true, 404],
        [ServiceErrorCode.VALIDATION_ERROR, 'AGREEMENT_TOURIST_VIP_REDUNDANT', true, 422]
    ] as const) {
        const json = vi.fn();
        const ctx = {
            req: { method: 'POST', path: '/test' },
            get: () => 'request',
            json
        } as unknown as Context;
        handleRouteError(
            new ServiceError(code, reason, { payerSubscriptionId: 'payer' }, reason),
            ctx
        );
        expect(json).toHaveBeenCalledWith(
            expect.objectContaining({ error: expect.objectContaining({ code, reason }) }),
            status,
            undefined
        );
        expect(json.mock.calls[0]?.[0].error.details).toEqual(
            published ? { payerSubscriptionId: 'payer' } : undefined
        );
    }
});
