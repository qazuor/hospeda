/**
 * HOS-2669 (owner decision D11): the eligibility HOS-2292 left is extended to a per-listing
 * add-on. When the purchase names the listing, the rubro is judged against THAT listing and not
 * against every live listing of the owner.
 */
import { type CoverageSource, CoverageSourceSchema } from '@repo/billing-verticals-contract';
import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { createAddonEligibility } from '../../src/addon-eligibility/create-addon-eligibility';
import { createInMemoryCatalog, planVersionRow } from '../plan-catalog/in-memory-catalog-reader';

const OWNER = 'owner-1';
const NIGHTLIFE_LISTING = '11111111-1111-4111-8111-111111111111';
const FOOD_LISTING = '22222222-2222-4222-8222-222222222222';
const LINES_BY_LISTING: Readonly<Record<string, readonly string[]>> = {
    [NIGHTLIFE_LISTING]: ['nightlife'],
    [FOOD_LISTING]: ['food']
};

function setup() {
    const catalog = createInMemoryCatalog();
    const planVersionId = catalog.addPlanVersion(
        planVersionRow({
            vertical: 'venue',
            entitlements: [
                {
                    key: 'venue_guest_list',
                    planQuota: null,
                    trialQuota: null,
                    aggregationStrategy: 'MAX'
                }
            ],
            limits: [{ key: 'max_venue_guest_list_size', value: 100, aggregationStrategy: 'SUM' }]
        })
    );
    const addonVersionId = catalog.addAddonVersion({
        addonId: 'guest-list-pack',
        validity: 'WHILE_SUBSCRIPTION_ALIVE',
        validityDays: null,
        scopeType: 'LISTING',
        entitlements: [],
        limits: [{ key: 'max_venue_guest_list_size', value: 100 }]
    });
    const subscription: CoverageSource = CoverageSourceSchema.parse({
        type: 'SUBSCRIPTION',
        reference: { kind: 'PLAN_VERSION', planVersionId },
        scope: 'VERTICAL',
        target: null,
        since: new Date('2026-01-01'),
        until: 'NO_KNOWN_DATE',
        charged: true,
        floor: null
    });
    const seen: { listingId?: string }[] = [];
    const { addonEligibility } = createAddonEligibility({
        reader: catalog.reader,
        billing: { coverage: async () => ({ covered: true, sources: [subscription] }) },
        trials: { findTrial: async () => null },
        businessLines: {
            findOwnerBusinessLines: async ({ listingId }) => {
                seen.push({ listingId });
                return listingId === undefined
                    ? ['nightlife', 'food']
                    : (LINES_BY_LISTING[listingId] ?? []);
            }
        }
    });
    return { addonEligibility, addonVersionId, seen };
}

describe('addonEligibility for a per-listing add-on (HOS-2669, D11)', () => {
    it('is eligible for the nightlife listing of an owner who also has a food listing', async () => {
        const { addonEligibility, addonVersionId, seen } = setup();
        expect(
            await addonEligibility({
                userId: OWNER,
                addonVersionId,
                vertical: VerticalEnum.VENUE,
                listingId: NIGHTLIFE_LISTING
            })
        ).toEqual({ eligible: true });
        expect(seen).toEqual([{ listingId: NIGHTLIFE_LISTING }]);
    });

    it('answers RUBRO_MISMATCH for the food listing of the same owner', async () => {
        const { addonEligibility, addonVersionId } = setup();
        expect(
            await addonEligibility({
                userId: OWNER,
                addonVersionId,
                vertical: VerticalEnum.VENUE,
                listingId: FOOD_LISTING
            })
        ).toEqual({ eligible: false, reason: 'RUBRO_MISMATCH' });
    });

    it('keeps judging every listing of the owner when no listing is named', async () => {
        const { addonEligibility, addonVersionId, seen } = setup();
        expect(
            await addonEligibility({
                userId: OWNER,
                addonVersionId,
                vertical: VerticalEnum.VENUE
            })
        ).toEqual({ eligible: true });
        expect(seen).toEqual([{ listingId: undefined }]);
    });
});
