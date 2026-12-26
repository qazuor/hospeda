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

    it.each([
        ...AGREEMENT_REASONS_WITH_PUBLIC_DETAILS
    ])('publishes details for reason %s with debug errors off', (reason) => {
        const { ctx, calls } = createMockContext();
        const details = { marker: reason };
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
