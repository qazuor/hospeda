import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS,
    PRODUCTION_PLAN_VENUE_NOTIFICATION_LIMIT_GRANTS,
    PRODUCTION_PLAN_VENUE_NOTIFICATION_TRIAL_LIMIT_GRANTS
} from '../../src/catalog/next-version-entitlements.js';

describe('venue follower-notice grants (HOS-2281)', () => {
    it('grants the entitlement only to Pro and Premium, never to Basico or the trial', () => {
        // Arrange / Act
        const rows = PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS.map(
            ({ vertical, slug, key }) => [vertical, slug, key]
        );

        // Assert
        expect(rows).toEqual([
            ['venue', 'venue-pro', 'venue_event_notifications'],
            ['venue', 'venue-premium', 'venue_event_notifications']
        ]);
    });

    it('caps the monthly notices at 4 on Pro and none on Premium, with no trial row', () => {
        // Arrange / Act
        const rows = PRODUCTION_PLAN_VENUE_NOTIFICATION_LIMIT_GRANTS.map(
            ({ vertical, slug, limit }) => [vertical, slug, limit.key, limit.value]
        );

        // Assert
        expect(rows).toEqual([
            ['venue', 'venue-pro', 'max_venue_event_notifications_per_month', 4],
            [
                'venue',
                'venue-premium',
                'max_venue_event_notifications_per_month',
                UNLIMITED_LIMIT_VALUE
            ]
        ]);
    });

    it('caps the venue trial at 2 notices per month as an override, never an entitlement', () => {
        // Arrange / Act
        const rows = PRODUCTION_PLAN_VENUE_NOTIFICATION_TRIAL_LIMIT_GRANTS.map(
            ({ vertical, slug, limit }) => [vertical, slug, limit.key, limit.value]
        );

        // Assert
        expect(rows).toEqual([['venue', 'trial', 'max_venue_event_notifications_per_month', 2]]);
        expect(
            PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS.map(({ slug }) => slug)
        ).not.toContain('trial');
    });
});
