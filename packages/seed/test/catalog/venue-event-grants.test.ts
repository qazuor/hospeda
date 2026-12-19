import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    PRODUCTION_PLAN_VENUE_EVENT_ENTITLEMENT_GRANTS,
    PRODUCTION_PLAN_VENUE_EVENT_LIMIT_GRANTS
} from '../../src/catalog/next-version-entitlements.js';

describe('venue event grants (HOS-2280)', () => {
    it('grants only the owner-approved entitlement matrix', () => {
        // Arrange / Act
        const rows = PRODUCTION_PLAN_VENUE_EVENT_ENTITLEMENT_GRANTS.map(
            ({ vertical, slug, key }) => [vertical, slug, key]
        );

        // Assert
        expect(rows).toEqual([
            ['venue', 'venue-basico', 'manage_venue_events'],
            ['venue', 'venue-pro', 'venue_event_recurrence'],
            ['venue', 'venue-premium', 'venue_event_recurrence'],
            ['venue', 'venue-premium', 'venue_event_stats']
        ]);
        expect(rows).not.toContainEqual(['venue', 'trial', 'venue_event_recurrence']);
        expect(rows.flat()).not.toContain('view_advanced_stats');
        expect(rows.flat()).not.toContain('can_embed_video');
    });

    it('grants the active-event cap to every paid plan and the venue trial override', () => {
        // Arrange / Act
        const rows = PRODUCTION_PLAN_VENUE_EVENT_LIMIT_GRANTS.map(({ vertical, slug, limit }) => [
            vertical,
            slug,
            limit.key,
            limit.value
        ]);

        // Assert
        expect(rows).toEqual([
            ['venue', 'venue-basico', 'max_venue_active_events', 1],
            ['venue', 'venue-pro', 'max_venue_active_events', 10],
            ['venue', 'venue-premium', 'max_venue_active_events', UNLIMITED_LIMIT_VALUE],
            ['venue', 'trial', 'max_venue_active_events', 1]
        ]);
    });
});
