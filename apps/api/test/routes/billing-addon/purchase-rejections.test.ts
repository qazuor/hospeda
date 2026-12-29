import { PURCHASE_ADDON_REFUSAL_REASONS } from '@repo/service-core';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import {
    answerPurchaseRefusal,
    eligibilityDetails,
    PURCHASE_REJECTION_ANSWERS
} from '../../../src/routes/billing-addon/purchase-rejections';

describe('addon purchase refusal mapping', () => {
    it('answers 409 ADDON_ORDER_REQUEST_ABANDONED for an abandoned order id', () => {
        expect(PURCHASE_REJECTION_ANSWERS.ORDER_REQUEST_ABANDONED).toEqual({
            status: 409,
            code: 'ADDON_ORDER_REQUEST_ABANDONED'
        });
    });

    it('answers 409 ADDON_EVENT_ALREADY_FEATURED for an event that is already featured', () => {
        expect(PURCHASE_REJECTION_ANSWERS.EVENT_ALREADY_FEATURED).toEqual({
            status: 409,
            code: 'ADDON_EVENT_ALREADY_FEATURED'
        });
    });

    it('HOS-3585: answers 409 ALREADY_EXISTS with the agreement reason', async () => {
        const app = new Hono();
        app.get('/', (ctx) =>
            answerPurchaseRefusal({ reason: 'AGREEMENT_ADDONS_NOT_AVAILABLE', ctx })
        );

        const response = await app.request('/');

        expect(response.status).toBe(409);
        expect((await response.json()).error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_ADDONS_NOT_AVAILABLE'
        });
    });

    it('maps every closed refusal reason', () => {
        expect(Object.keys(PURCHASE_REJECTION_ANSWERS).sort()).toEqual(
            [...PURCHASE_ADDON_REFUSAL_REASONS].sort()
        );
    });
});

describe('ADDON_NOT_ELIGIBLE says why (HOS-3195, HOS-2292 AC-2)', () => {
    it.each([
        'RUBRO_MISMATCH',
        'NO_BASE_CAPACITY',
        'ALREADY_GRANTED'
    ] as const)('publishes %s in error.details.reason', async (eligibilityReason) => {
        const app = new Hono();
        app.get('/', (ctx) =>
            answerPurchaseRefusal({ reason: 'NOT_ELIGIBLE', eligibilityReason, ctx })
        );

        const response = await app.request('/');
        const body = await response.json();

        expect(response.status).toBe(409);
        expect(body.error).toMatchObject({
            code: 'ADDON_NOT_ELIGIBLE',
            reason: 'NOT_ELIGIBLE',
            details: { reason: eligibilityReason }
        });
    });

    it('adds nothing to a refusal that is not NOT_ELIGIBLE', () => {
        expect(
            eligibilityDetails({ reason: 'NO_VALID_TITLE', eligibilityReason: 'RUBRO_MISMATCH' })
        ).toEqual({});
    });

    it('adds nothing when the eligibility decision gave no reason', () => {
        expect(eligibilityDetails({ reason: 'NOT_ELIGIBLE' })).toEqual({});
    });
});
