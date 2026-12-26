/**
 * `readApiRefusal` (HOS-4154): reads the refusal out of the error that the real `fetchApi`
 * builds from the JSON the API sends.
 */

import { MODERATION_ALREADY_RESOLVED_REASON } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { ApiError, readApiRefusal } from '@/lib/errors';

const metadata = { timestamp: '2026-12-26T10:00:00.000Z', requestId: 'req-1' };

/** The error `fetchApi` throws when the API answers `body` with `status`. */
async function failWith(status: number, body: string): Promise<unknown> {
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(body, { status }))
    );
    try {
        await fetchApi({ path: '/api/v1/admin/reviews/1/moderate', method: 'POST', body: {} });
    } catch (error) {
        return error;
    }
    throw new Error('The request should have failed');
}

const refusal = (error: Record<string, unknown>) =>
    JSON.stringify({ success: false, error, metadata });

describe('readApiRefusal', () => {
    beforeEach(() => {
        vi.stubEnv('VITE_API_URL', 'http://api.test');
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it('should read the conflict of an already resolved item', async () => {
        const error = await failWith(
            409,
            refusal({
                code: 'ALREADY_EXISTS',
                message: 'Moderation already resolved',
                reason: MODERATION_ALREADY_RESOLVED_REASON,
                details: { currentState: 'APPROVED' }
            })
        );

        expect(readApiRefusal(error)).toEqual({
            status: 409,
            code: 'ALREADY_EXISTS',
            reason: MODERATION_ALREADY_RESOLVED_REASON,
            details: { currentState: 'APPROVED' }
        });
    });

    it('should not take another 409 for the conflict', async () => {
        const error = await failWith(
            409,
            refusal({ code: 'ALREADY_EXISTS', message: 'Slug already taken' })
        );

        expect(readApiRefusal(error)).toEqual({
            status: 409,
            code: 'ALREADY_EXISTS',
            reason: null,
            details: null
        });
    });

    it('should tell a 403 with a reason from a plain one', async () => {
        const uploader = await failWith(
            403,
            refusal({
                code: 'FORBIDDEN',
                message: 'Uploader cannot approve',
                reason: 'MEDIA_UPLOADER_CANNOT_APPROVE'
            })
        );
        const plain = await failWith(403, refusal({ code: 'FORBIDDEN', message: 'Forbidden' }));

        expect(readApiRefusal(uploader)?.reason).toBe('MEDIA_UPLOADER_CANNOT_APPROVE');
        expect(readApiRefusal(plain)).toMatchObject({ status: 403, reason: null });
    });

    it('should read a validation error, whose details are a list', async () => {
        const error = await failWith(
            400,
            refusal({
                code: 'VALIDATION_ERROR',
                message: 'Invalid data',
                details: [{ field: 'reason', messageKey: 'required', code: 'custom' }]
            })
        );

        expect(readApiRefusal(error)).toEqual({
            status: 400,
            code: 'VALIDATION_ERROR',
            reason: null,
            details: null
        });
    });

    it.each([
        ['an answer that is not the envelope', () => failWith(502, '<html>Bad gateway</html>')],
        ['a network failure', async () => new TypeError('Failed to fetch')],
        ['an error without a body', async () => new ApiError('Conflict', { status: 409 })]
    ])('should return null for %s', async (_case, makeError) => {
        expect(readApiRefusal(await makeError())).toBeNull();
    });
});
