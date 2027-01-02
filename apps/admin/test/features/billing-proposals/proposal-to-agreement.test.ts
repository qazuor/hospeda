/** From an accepted proposal to the wizard's data and its private plans (HOS-3330, HOS-3331). */

import { CreatePrivatePlanRequestSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { parseAgreementPrefill } from '@/features/billing-agreements/lib/agreement-wizard-prefill';
import {
    findEqualPrivatePlan,
    privatePlanSlug,
    proposalToAgreementDraft,
    toPrivatePlanRequest
} from '@/features/billing-proposals/lib/proposal-to-agreement';
import {
    ADDON_VERSION,
    conversion,
    equalPlan,
    line,
    options,
    PROPOSAL,
    QUOTED_VERSION,
    USER
} from './conversion-fixtures';

const base = options.basePlans[0] as (typeof options.basePlans)[number];
const parsedConversion = {
    ...conversion,
    acceptedAt: new Date(conversion.acceptedAt),
    issuedAt: new Date(conversion.issuedAt)
} as never;

describe('toPrivatePlanRequest', () => {
    it('should send an adjusted line with its complements apart', () => {
        const request = toPrivatePlanRequest({ line, base, name: ' Hostería Sol · Alojamientos ' });
        expect(request).toEqual({
            vertical: 'accommodation',
            name: 'Hostería Sol · Alojamientos',
            slug: 'hosteria-sol-alojamientos',
            basePlanVersionId: QUOTED_VERSION,
            inheritsTouristVip: true,
            // The BASE key of the plan stays; the commercial one the line dropped does not.
            entitlements: [
                { key: 'recover_own_listing', planQuota: null },
                { key: 'featured_listing', planQuota: null }
            ],
            // Without the 2 x 20 photos of the complement: the server folds once.
            limits: [{ key: 'max_photos_per_accommodation', value: 30 }],
            complements: [{ addonVersionId: ADDON_VERSION, quantity: 2 }]
        });
        expect(CreatePrivatePlanRequestSchema.safeParse(request).success).toBe(true);
    });

    it('should send an unadjusted line without complements as it is', () => {
        const plain = {
            ...line,
            adjusted: false,
            entitlements: [{ key: 'priority_support', label: 'Soporte', quota: null }],
            limits: [{ key: 'max_photos_per_accommodation', label: 'Fotos', value: 10 }],
            complements: []
        };
        expect(toPrivatePlanRequest({ line: plain, base, name: 'Plan' })).toMatchObject({
            entitlements: [
                { key: 'recover_own_listing', planQuota: null },
                { key: 'priority_support', planQuota: null }
            ],
            limits: [{ key: 'max_photos_per_accommodation', value: 10 }],
            complements: []
        });
    });

    it('should make a slug without accents or punctuation, at most 64 long', () => {
        expect(privatePlanSlug({ name: '¡Ñandú & Cía!' })).toBe('nandu-cia');
        expect(privatePlanSlug({ name: 'a'.repeat(100) })).toHaveLength(64);
    });
});

describe('findEqualPrivatePlan', () => {
    const find = (plan = equalPlan) => findEqualPrivatePlan({ line, base, options, plans: [plan] });
    const version = equalPlan.currentVersion;

    it('should find the plan that grants exactly the same', () => {
        expect(find()).toBe(equalPlan);
    });

    it.each([
        ['another origin', { ...equalPlan, originPlan: { planId: USER, name: 'x' } }],
        [
            'another feature',
            {
                ...equalPlan,
                currentVersion: { ...version, entitlements: version.entitlements.slice(1) }
            }
        ],
        [
            'another limit',
            {
                ...equalPlan,
                currentVersion: {
                    ...version,
                    limits: [{ key: 'max_photos_per_accommodation', value: 69 }]
                }
            }
        ],
        [
            'another complement quantity',
            {
                ...equalPlan,
                currentVersion: {
                    ...version,
                    complements: version.complements.map((row) => ({ ...row, quantity: 1 }))
                }
            }
        ],
        [
            'another Tourist VIP',
            { ...equalPlan, currentVersion: { ...version, inheritsTouristVip: false } }
        ]
    ])('should not present a plan with %s as equal', (_, plan) => {
        expect(find(plan)).toBeNull();
    });

    it('should present nothing as equal when an add-on can no longer be read', () => {
        const without = { ...options, complements: [] };
        expect(
            findEqualPrivatePlan({ line, base, options: without, plans: [equalPlan] })
        ).toBeNull();
    });
});

describe('proposalToAgreementDraft', () => {
    it('should carry the proposal into the wizard, each line without its plan', () => {
        const draft = parseAgreementPrefill({
            initialDraft: proposalToAgreementDraft({
                conversion: parsedConversion,
                customer: { kind: 'EXISTING', userId: USER }
            })
        });
        expect(draft).toMatchObject({
            proposalId: PROPOSAL,
            customer: { kind: 'EXISTING', userId: USER },
            tradeName: 'Hostería Sol',
            lines: [{ vertical: 'accommodation', planVersionId: '' }],
            items: ['Fotos profesionales'],
            amountMinor: 150000,
            cycle: 'annual',
            paymentMethod: 'CARD'
        });
    });

    it('should open a new customer with the recipient, never declaring consent', () => {
        const draft = proposalToAgreementDraft({
            conversion: parsedConversion,
            customer: { kind: 'NEW' }
        });
        expect(draft.customer).toEqual({
            kind: 'NEW',
            email: 'ana@example.com',
            name: 'Ana Pérez',
            customerAsked: false
        });
    });

    it('should still drop a line without plan outside a conversion', () => {
        expect(
            parseAgreementPrefill({
                initialDraft: { lines: [{ vertical: 'partner', planVersionId: '' }] }
            }).lines
        ).toEqual([]);
    });
});
