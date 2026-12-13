import { describe, expect, it } from 'vitest';
import {
    OwnerRecurringAddonSchema,
    OwnerRecurringAddonsResponseSchema
} from '../../../src/api/billing/addon-withdrawal.schema';

const base = {
    addonInstanceId: '2f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11',
    slug: 'extra-experiences-1',
    name: 'Extra Experience Listing (+1)',
    chargeKind: 'PERIODICO',
    cycle: 'monthly',
    price: 120000,
    currency: 'ARS',
    status: 'ACTIVE',
    targetId: null,
    targetName: null,
    scopeType: 'VERTICAL_SUBSCRIPTION',
    verticals: ['experience'],
    nextRenewalAt: null
} as const;

describe('OwnerRecurringAddonSchema', () => {
    it('preserves the catalog slug in an owner recurring addon', () => {
        const parsed = OwnerRecurringAddonSchema.parse(base);

        expect(parsed.slug).toBe('extra-experiences-1');
    });

    it('carries the scope, the verticals and the next renewal (HOS-2988)', () => {
        const parsed = OwnerRecurringAddonSchema.parse({
            ...base,
            scopeType: 'LISTING',
            verticals: ['accommodation'],
            nextRenewalAt: '2026-12-31T03:00:00.000Z'
        });

        expect(parsed.scopeType).toBe('LISTING');
        expect(parsed.verticals).toEqual(['accommodation']);
        expect(parsed.nextRenewalAt).toBe('2026-12-31T03:00:00.000Z');
    });

    it('accepts an empty verticals list and a null renewal', () => {
        const result = OwnerRecurringAddonsResponseSchema.safeParse({
            items: [{ ...base, verticals: [] }]
        });

        expect(result.success).toBe(true);
    });

    it('still parses the shape an API from before HOS-2988 sends (deploy order)', () => {
        const { scopeType, verticals, nextRenewalAt, ...oldShape } = base;
        const result = OwnerRecurringAddonsResponseSchema.safeParse({ items: [oldShape] });

        expect(result.success).toBe(true);
        expect(scopeType).toBeDefined();
        expect(verticals).toBeDefined();
        expect(nextRenewalAt).toBeNull();
    });

    it('rejects an unknown scope type', () => {
        expect(OwnerRecurringAddonSchema.safeParse({ ...base, scopeType: 'PLANET' }).success).toBe(
            false
        );
    });

    it('rejects a renewal that is not an ISO datetime', () => {
        expect(
            OwnerRecurringAddonSchema.safeParse({ ...base, nextRenewalAt: 'next friday' }).success
        ).toBe(false);
    });
});
