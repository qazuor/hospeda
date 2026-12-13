import { describe, expect, it } from 'vitest';
import { PRODUCTION_PLAN_ADVANCED_STATS_GRANTS } from '../../src/catalog/next-version-entitlements.js';

describe('PRODUCTION_PLAN_ADVANCED_STATS_GRANTS (HOS-2938)', () => {
    it('lists only the Premium plans of venue and experience (owner decision 2026-12-09)', () => {
        // Arrange
        const slugs = PRODUCTION_PLAN_ADVANCED_STATS_GRANTS.map(({ slug }) => slug);

        // Assert
        expect(slugs).toEqual(['venue-premium', 'experience-premium']);
        for (const slug of slugs) expect(slug).not.toMatch(/basico|-pro$|trial|floor/);
    });

    it('never lists accommodation, whose Premium carries the key in the baseline', () => {
        expect(PRODUCTION_PLAN_ADVANCED_STATS_GRANTS.map(({ vertical }) => vertical)).toEqual([
            'venue',
            'experience'
        ]);
    });
});
