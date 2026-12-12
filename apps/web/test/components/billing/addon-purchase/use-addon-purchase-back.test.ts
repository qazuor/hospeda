import { describe, expect, it } from 'vitest';
import {
    ADDON_PURCHASE_STEP_INDEX,
    resolveBackView
} from '@/components/billing/addon-purchase/use-addon-purchase-back';

const listing = {
    listingId: 'l1',
    name: 'Ficha',
    vertical: 'venue',
    publicationStatus: 'PUBLISHED',
    recurringListingAddons: 0,
    recurringListingAddonItems: [],
    notices: []
} as never;
const subscription = { id: 's1', vertical: 'venue', planName: 'Básico' };

describe('ADDON_PURCHASE_STEP_INDEX (HOS-2988)', () => {
    it('keeps the summary at step 3 so the stepper marks 1 and 2 as done after an auto-selection', () => {
        expect(ADDON_PURCHASE_STEP_INDEX.OFFERS).toBe(0);
        expect(ADDON_PURCHASE_STEP_INDEX.TARGETS).toBe(1);
        expect(ADDON_PURCHASE_STEP_INDEX.SUBSCRIPTIONS).toBe(1);
        expect(ADDON_PURCHASE_STEP_INDEX.SUMMARY).toBe(2);
    });
});

describe('resolveBackView with an auto-selected destination (AC-3.5)', () => {
    it('goes from the summary back to the offers, never to a picker that was not shown (listing)', () => {
        expect(
            resolveBackView({
                view: 'SUMMARY',
                target: listing,
                subscriptionTarget: null,
                subscriptionTargetCount: 0,
                autoSelected: true
            })
        ).toBe('OFFERS');
    });

    it('goes back to the offers for an auto-selected subscription and for the account', () => {
        expect(
            resolveBackView({
                view: 'SUMMARY',
                target: null,
                subscriptionTarget: subscription,
                subscriptionTargetCount: 1,
                autoSelected: true
            })
        ).toBe('OFFERS');
        expect(
            resolveBackView({
                view: 'SUMMARY',
                target: null,
                subscriptionTarget: null,
                subscriptionTargetCount: 0,
                autoSelected: true
            })
        ).toBe('OFFERS');
    });

    it('still goes back to the picker when the owner chose', () => {
        expect(
            resolveBackView({
                view: 'SUMMARY',
                target: listing,
                subscriptionTarget: null,
                subscriptionTargetCount: 0,
                autoSelected: false
            })
        ).toBe('TARGETS');
        expect(
            resolveBackView({
                view: 'SUMMARY',
                target: null,
                subscriptionTarget: subscription,
                subscriptionTargetCount: 2
            })
        ).toBe('SUBSCRIPTIONS');
    });
});
