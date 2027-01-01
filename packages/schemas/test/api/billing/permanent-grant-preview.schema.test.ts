import { describe, expect, it } from 'vitest';
import {
    LivePermanentGrantParamsSchema,
    LivePermanentGrantResponseSchema,
    PermanentGrantPreviewResponseSchema,
    PermanentGrantRevocationPreviewResponseSchema
} from '../../../src/api/billing/permanent-grant-preview.schema.js';

const ID = '7a1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b';
const user = { type: 'user', id: ID, name: 'Ana Pérez', context: [], status: 'ok' };
const plan = { type: 'plan', id: ID, name: 'Profesional', context: [], status: 'ok' };
const subscription = { ...plan, type: 'subscription', name: 'Ana Pérez · Profesional' };
const subject = { beneficiary: user, plans: [plan] };
const emptyEffects = {
    ...subject,
    stoppedCharges: [],
    endingCourtesies: [],
    closedDeferredBalances: [],
    convertedAddons: []
};

describe('AC:B13a:6 (support) — permanent grant preview contracts', () => {
    it('accepts the real effects shape and empty arrays', () => {
        expect(PermanentGrantPreviewResponseSchema.safeParse(emptyEffects).success).toBe(true);
        expect(
            PermanentGrantPreviewResponseSchema.safeParse({
                ...subject,
                stoppedCharges: [
                    {
                        subscription,
                        subscriptionId: ID,
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        providerEmail: true
                    }
                ],
                endingCourtesies: [
                    {
                        subscriptionId: ID,
                        vertical: 'accommodation',
                        endsAt: '2026-11-07T00:00:00.000Z',
                        providerEmail: true
                    }
                ],
                closedDeferredBalances: [
                    { courtesyGrantId: ID, vertical: 'accommodation', balanceMonths: 3 }
                ],
                convertedAddons: [
                    {
                        addonInstanceId: ID,
                        addonName: 'Addon',
                        complementSubscriptionId: ID,
                        providerEmail: true
                    }
                ]
            }).success
        ).toBe(true);
    });

    it('requires the fixed revocation facts', () => {
        const preview = {
            ...subject,
            stoppedCharges: [{ subscriptionId: ID, subscription }],
            permanentGrantId: ID,
            verticalsLosingService: ['accommodation'],
            addonsTurnedOff: [],
            trialReturns: false,
            oldDebitResumes: false
        };
        expect(PermanentGrantRevocationPreviewResponseSchema.safeParse(preview).success).toBe(true);
        expect(
            PermanentGrantRevocationPreviewResponseSchema.safeParse({
                ...preview,
                trialReturns: true
            }).success
        ).toBe(false);
    });

    it('accepts a null live grant and validates beneficiary UUID', () => {
        expect(
            LivePermanentGrantResponseSchema.safeParse({ beneficiary: user, grant: null }).success
        ).toBe(true);
        expect(
            LivePermanentGrantResponseSchema.safeParse({
                beneficiary: user,
                grant: {
                    permanentGrantId: ID,
                    includesAddons: false,
                    createdAt: '2026-11-07T00:00:00.000Z',
                    anchors: [{ vertical: 'venue', planId: ID, plan, floorPlanVersionId: ID }]
                }
            }).success
        ).toBe(true);
        expect(LivePermanentGrantParamsSchema.safeParse({ userId: 'bad' }).success).toBe(false);
    });

    it.each([
        ['grant or anchor', PermanentGrantPreviewResponseSchema, emptyEffects],
        [
            'revocation',
            PermanentGrantRevocationPreviewResponseSchema,
            {
                ...subject,
                permanentGrantId: ID,
                verticalsLosingService: [],
                addonsTurnedOff: [],
                stoppedCharges: [],
                trialReturns: false,
                oldDebitResumes: false
            }
        ],
        ['live grant', LivePermanentGrantResponseSchema, { beneficiary: user, grant: null }]
    ] as const)('%s: an answer without the person is not valid (HOS-4576)', (_, schema, answer) => {
        expect(schema.safeParse(answer).success).toBe(true);
        expect(schema.safeParse({ ...answer, beneficiary: undefined }).success).toBe(false);
    });
});
