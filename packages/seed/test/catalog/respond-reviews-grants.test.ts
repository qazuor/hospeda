import { describe, expect, it } from 'vitest';
import { PRODUCTION_PLAN_RESPOND_REVIEWS_GRANTS } from '../../src/catalog/next-version-entitlements.js';

describe('PRODUCTION_PLAN_RESPOND_REVIEWS_GRANTS (HOS-2707)', () => {
    it('lists Basico, Pro and Premium of venue and experience (owner decision 2026-11-29)', () => {
        expect(PRODUCTION_PLAN_RESPOND_REVIEWS_GRANTS.map(({ slug }) => slug)).toEqual([
            'venue-basico',
            'venue-pro',
            'venue-premium',
            'experience-basico',
            'experience-pro',
            'experience-premium'
        ]);
    });

    it('never lists accommodation (already in the 0144 baseline), a trial plan or a floor plan', () => {
        for (const { vertical, slug } of PRODUCTION_PLAN_RESPOND_REVIEWS_GRANTS) {
            expect(['venue', 'experience']).toContain(vertical);
            expect(slug).not.toMatch(/trial|floor/);
        }
    });
});
