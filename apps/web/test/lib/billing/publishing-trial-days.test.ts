import { describe, expect, it } from 'vitest';
import type { AudienceTrialDays } from '@/lib/billing/audience-plans';
import { resolvePublishingTrialDays } from '@/lib/billing/publishing-trial-days';

const trial = (overrides: Partial<AudienceTrialDays>): AudienceTrialDays => ({
    tourist: null,
    host: 30,
    venue: 30,
    experience: 30,
    ...overrides
});

describe('resolvePublishingTrialDays (HOS-3088)', () => {
    it('returns the length every publishing audience shares', () => {
        // Arrange
        const trialDays = trial({ tourist: 7 });

        // Act
        const result = resolvePublishingTrialDays({ trialDays });

        // Assert
        expect(result).toEqual({ days: 30 });
    });

    it.each([
        ['host has no trial', { host: null }],
        ['venue has no trial', { venue: null }],
        ['experience failed to load', { experience: null }],
        ['two lengths differ', { venue: 14 }],
        ['a zero slipped through', { host: 0, venue: 0, experience: 0 }]
    ] as const)('returns null when %s', (_case, overrides) => {
        // Act
        const result = resolvePublishingTrialDays({ trialDays: trial(overrides) });

        // Assert
        expect(result).toEqual({ days: null });
    });
});
