import { describe, expect, it } from 'vitest';
import { isAlreadyGranted } from '@/lib/billing/addon-already-granted';
import { resolveAutoSelectedTarget } from '@/lib/billing/addon-auto-target';
import { addonPurchaseErrorMessage, isOfferFullyActive } from '@/lib/billing/addon-purchase';
import { createTranslations } from '@/lib/i18n';

const subscription = { id: 'sub', vertical: 'experience', planName: 'Premium' };
const refusal = (reason: string) => ({
    status: 409,
    code: 'ADDON_NOT_ELIGIBLE',
    reason: 'NOT_ELIGIBLE',
    message: 'NOT_ELIGIBLE',
    details: { reason }
});

describe('HOS-3221 already included add-on', () => {
    it('includes nothing when the response carries no list', () => {
        expect(isAlreadyGranted({ offer: {}, vertical: 'experience' })).toBe(false);
    });

    it('never auto-selects a destination whose plan already includes the add-on', () => {
        const result = resolveAutoSelectedTarget({
            scopeType: 'VERTICAL_SUBSCRIPTION',
            slug: 'vip',
            subscriptionTargets: [subscription],
            listingTargets: [],
            activeInstances: [],
            alreadyGrantedVerticals: ['experience']
        });

        expect(result).toEqual({ auto: false });
    });

    it('never auto-selects a listing whose plan already includes the add-on', () => {
        const result = resolveAutoSelectedTarget({
            scopeType: 'LISTING',
            slug: 'vip',
            subscriptionTargets: [],
            listingTargets: [{ listingId: 'bar', vertical: 'venue' }],
            activeInstances: [],
            alreadyGrantedVerticals: ['venue']
        });

        expect(result).toEqual({ auto: false });
    });

    it('reads as active when the only buyable destination already holds it', () => {
        const result = isOfferFullyActive({
            offer: {
                slug: 'vip',
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['accommodation', 'experience'],
                alreadyGrantedVerticals: ['experience']
            },
            active: [{ slug: 'vip', status: 'ACTIVE', targetId: 'acc' }],
            subscriptionTargets: [
                { id: 'acc', vertical: 'accommodation', planName: 'Basico' },
                subscription
            ]
        });

        expect(result).toBe(true);
    });

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('has its own %s message, distinct from the not eligible one', (locale) => {
        const { t } = createTranslations(locale);

        const granted = addonPurchaseErrorMessage({ error: refusal('ALREADY_GRANTED'), t });
        const missing = addonPurchaseErrorMessage({ error: refusal('NO_BASE_CAPACITY'), t });

        expect(granted).toBe(t('billing.addonPurchase.alreadyGranted'));
        expect(granted).not.toContain('alreadyGranted');
        expect(granted).not.toContain('MISSING');
        expect(missing).toBe(t('common.apiError.ADDON_NOT_ELIGIBLE'));
        expect(granted).not.toBe(missing);
    });
});
