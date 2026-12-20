/**
 * @file venue-notifications-transform.test.ts
 * @description `toVenueDetailPageProps` keeps `notificationsEnabled` fail-closed
 * (HOS-2266): only the API's boolean `true` mounts the «Seguir» and «Avisame»
 * islands; an absent flag (a payload cached before the field existed) or any other
 * value means no button.
 */
import { describe, expect, it } from 'vitest';
import { toVenueDetailPageProps } from '@/lib/api/transforms';

const item = (notificationsEnabled: unknown): Record<string, unknown> => ({
    id: 'v-1',
    slug: 'bar',
    name: 'El Bar',
    type: 'BAR',
    notificationsEnabled
});

describe('toVenueDetailPageProps - notificationsEnabled', () => {
    it('keeps the flag when the API says true', () => {
        // Arrange / Act
        const props = toVenueDetailPageProps({ item: item(true) });

        // Assert
        expect(props.notificationsEnabled).toBe(true);
    });

    it.each([
        ['false', false],
        ['absent', undefined],
        ['null', null],
        ['the string "true"', 'true'],
        ['the number 1', 1]
    ])('is false for %s', (_name, raw) => {
        // Arrange / Act
        const props = toVenueDetailPageProps({ item: item(raw) });

        // Assert
        expect(props.notificationsEnabled).toBe(false);
    });
});
