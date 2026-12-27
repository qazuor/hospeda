/**
 * HOS-3273: the status, code, reason and public details of every commercial
 * proposal refusal, in production (spec section 12, AC-1.5 to AC-1.7).
 */

import type { Context } from 'hono';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/utils/logger', () => ({
    apiLogger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

const env = vi.hoisted(() => ({ NODE_ENV: 'production', HOSPEDA_API_DEBUG_ERRORS: false }));

vi.mock('../../src/utils/env', () => ({ env, validateApiEnv: vi.fn() }));

import { COMMERCIAL_PROPOSAL_REASONS, type CommercialProposalReason } from '@repo/schemas';
import { proposalError } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { handleRouteError } from '../../src/utils/response-helpers';

type ErrorBody = {
    error: { code: string; details?: unknown; reason?: string };
};

const render = (error: unknown): { body: ErrorBody; status: number | undefined } => {
    const calls: { body: unknown; status: number | undefined }[] = [];
    const ctx = {
        req: { method: 'PUT', path: '/api/v1/admin/commercial-proposals/x/draft' },
        get: (key: string) => (key === 'requestId' ? 'req-3273' : undefined),
        json: (body: unknown, status?: number) => {
            calls.push({ body, status });
            return { body, status } as unknown as Response;
        }
    } as unknown as Context;
    handleRouteError(error, ctx);
    const [call] = calls;
    if (!call) throw new Error('handleRouteError did not respond');
    return { body: call.body as ErrorBody, status: call.status };
};

/** The service error as the route factory sees it (the `/types` entry). */
const refusal = (reason: CommercialProposalReason, details?: unknown): ServiceError => {
    const built = proposalError({ reason });
    return new ServiceError(built.code, built.message, details, built.reason);
};

const PATH = 'lines.0.complements.1';

/** reason, status, code, whether `{ path }` is published */
const EXPECTED = [
    ['PROPOSAL_NOT_FOUND', 404, 'NOT_FOUND', false],
    ['PROPOSAL_USER_NOT_FOUND', 404, 'NOT_FOUND', false],
    ['PROPOSAL_DUPLICATE_VERTICAL', 400, 'VALIDATION_ERROR', true],
    ['PROPOSAL_TEXT_NOT_PRINTABLE', 400, 'VALIDATION_ERROR', true],
    ['PROPOSAL_PLAN_NOT_AVAILABLE', 422, 'VALIDATION_ERROR', true],
    ['PROPOSAL_KEY_NOT_ALLOWED', 422, 'VALIDATION_ERROR', true],
    ['PROPOSAL_COMPLEMENT_NOT_ALLOWED', 422, 'VALIDATION_ERROR', true],
    ['PROPOSAL_PDF_TOO_LARGE', 422, 'VALIDATION_ERROR', false],
    ['PROPOSAL_NO_DRAFT', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_DRAFT_CHANGED', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_DRAFT_EXISTS', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_NOT_ISSUED', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_EXPIRED', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_NOT_LATEST_VERSION', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_SEND_KEY_CONFLICT', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_OUTCOME_ALREADY_SET', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_NO_OUTCOME', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_NOT_ACCEPTED', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_ALREADY_CONVERTED', 409, 'ALREADY_EXISTS', false],
    ['PROPOSAL_ERASED', 409, 'ALREADY_EXISTS', false]
] as const;

describe('handleRouteError: commercial proposal refusals (HOS-3273)', () => {
    it('covers every reason', () => {
        expect(EXPECTED.map(([reason]) => reason).sort()).toEqual(
            Object.values(COMMERCIAL_PROPOSAL_REASONS).sort()
        );
    });

    it.each(EXPECTED)('%s answers %i %s', (reason, status, code, publishesPath) => {
        const error = refusal(reason, { path: PATH, text: 'typed by staff' });

        const response = render(error);

        expect(response.status).toBe(status);
        expect(response.body.error.code).toBe(code);
        expect(response.body.error.reason).toBe(reason);
        expect(response.body.error.details).toStrictEqual(
            publishesPath ? { path: PATH } : undefined
        );
    });

    it('publishes no details when the path is not a string', () => {
        const response = render(
            refusal('PROPOSAL_KEY_NOT_ALLOWED', { path: { text: 'typed by staff' } })
        );

        expect(response.body.error.details).toBeUndefined();
    });

    it('drops the other details even with debug errors on', () => {
        env.HOSPEDA_API_DEBUG_ERRORS = true;
        const response = render(
            refusal('PROPOSAL_TEXT_NOT_PRINTABLE', { path: 'items.0', text: 'typed by staff' })
        );
        env.HOSPEDA_API_DEBUG_ERRORS = false;

        expect(response.body.error.details).toStrictEqual({ path: 'items.0' });
    });

    it('does not open details for another error that only carries a path', () => {
        const error = new ServiceError(refusal('PROPOSAL_KEY_NOT_ALLOWED').code, 'other', {
            path: PATH
        });

        const response = render(error);

        expect(response.status).toBe(400);
        expect(response.body.error.details).toBeUndefined();
    });
});
