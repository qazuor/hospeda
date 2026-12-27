/** HOS-3592 (AC-10.3): only the agreement staff gate answers without details. */
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { answerPauseRejection } from '../../../src/routes/billing-subscription/pause-rejections';

const FORBIDDEN = 'ADMINISTRATIVE_ACTION_FORBIDDEN';

async function answer(input: { readonly reason: string; readonly details?: unknown }) {
    const { reason, details } = input;
    const error = new ServiceError(ServiceErrorCode.ALREADY_EXISTS, reason, details, reason);
    const app = new Hono().get('/', (ctx) => answerPauseRejection({ error, ctx }));
    const response = await app.request('/');
    return { status: response.status, error: (await response.json()).error };
}

describe('answerPauseRejection', () => {
    it('answers the gate, which throws no details, without details', async () => {
        const { status, error } = await answer({ reason: FORBIDDEN });

        expect(status).toBe(403);
        expect(error).toMatchObject({ code: 'FORBIDDEN', reason: FORBIDDEN });
        expect(error).not.toHaveProperty('details');
    });

    it.each([
        ['the self-act refusal', FORBIDDEN, { reason: FORBIDDEN }],
        ['another refusal without details', 'NOT_IN_COURTESY', undefined]
    ])('keeps the reason in the details of %s', async (_name, reason, details) => {
        const { error } = await answer({ reason, details });

        expect(error.details).toEqual({ reason });
    });
});
