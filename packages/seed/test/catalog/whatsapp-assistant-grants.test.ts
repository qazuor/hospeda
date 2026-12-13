import { describe, expect, it } from 'vitest';
import { PRODUCTION_PLAN_WHATSAPP_ASSISTANT_GRANTS } from '../../src/catalog/next-version-entitlements.js';

describe('PRODUCTION_PLAN_WHATSAPP_ASSISTANT_GRANTS (HOS-2185 T-041)', () => {
    it('lists only the Premium plan of accommodation, venue and experience', () => {
        // Arrange
        const pairs = PRODUCTION_PLAN_WHATSAPP_ASSISTANT_GRANTS.map(
            ({ vertical, slug }) => `${vertical}/${slug}`
        );

        // Assert
        expect(pairs).toEqual([
            'accommodation/owner-premium',
            'venue/venue-premium',
            'experience/experience-premium'
        ]);
    });

    it('carries the access key as a boolean row and the 300 monthly interactions limit', () => {
        for (const grant of PRODUCTION_PLAN_WHATSAPP_ASSISTANT_GRANTS) {
            expect(grant.entitlement.key).toBe('whatsapp_assistant_access');
            expect(grant.limit.key).toBe('max_whatsapp_interactions_per_month');
            expect(grant.limit.value).toBe(300);
        }
    });

    it('never grants a Basico, Pro, trial, floor or pre-trial plan', () => {
        const slugs = PRODUCTION_PLAN_WHATSAPP_ASSISTANT_GRANTS.map((g) => g.slug as string);
        for (const slug of slugs) expect(slug).toMatch(/premium$/);
    });
});
