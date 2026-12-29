/** HOS-3588 (AC-9.1): the answer of a permanent grant over an agreement vertical. */
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { answerRejection } from '../../../src/routes/billing-permanent-grant/admin/rejections';

const REASON = 'PERMANENT_GRANT_VERTICAL_IN_AGREEMENT';

describe('permanent grant refusals', () => {
    it('answers 409 ALREADY_EXISTS with the agreement reason', async () => {
        const error = new ServiceError(ServiceErrorCode.ALREADY_EXISTS, REASON, undefined, REASON);
        const app = new Hono().get('/', (ctx) => answerRejection({ error, ctx }));

        const response = await app.request('/');

        expect(response.status).toBe(409);
        expect((await response.json()).error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: REASON
        });
    });
});
