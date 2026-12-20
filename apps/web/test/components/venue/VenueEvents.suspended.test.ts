/**
 * @file VenueEvents.suspended.test.ts
 * @description HOS-2269: the public «Suspendido» chip and the hidden «Avisame».
 *
 * `.astro` cannot be rendered in Vitest, so the template is read as source (same
 * approach as `VenueEvents.featured.test.ts`); the data path and labels run for real.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toVenueDetailPageProps } from '../../../src/lib/api/transforms';
import { createTranslations } from '../../../src/lib/i18n';

const source = readFileSync(
    resolve(__dirname, '../../../src/components/venue/VenueEvents.astro'),
    'utf8'
);

const events = (raw: Record<string, unknown>[]) =>
    toVenueDetailPageProps({ item: { slug: 'v', name: 'V', venueEvents: raw } }).venueEvents ?? [];

describe('VenueEvents suspended chip (HOS-2269)', () => {
    it('renders the chip only behind the next-occurrence check', () => {
        expect(source).toContain('isSuspendedForNextOccurrence({');
        expect(source).toContain('{suspended && (');
        expect(source).toContain('data-venue-event-suspended');
    });

    it('hides «Avisame» for a suspended entry', () => {
        expect(source).toContain('notificationsEnabled === true && !suspended && (');
    });

    it('stays session-blind: reads no session or cookie', () => {
        expect(source).not.toMatch(/Astro\.(locals|cookies|request)/);
    });

    it.each([
        ['es', 'Suspendido'],
        ['en', 'Suspended'],
        ['pt', 'Suspenso']
    ] as const)('labels the chip in %s', (locale, label) => {
        const { t } = createTranslations(locale);
        expect(t('venue.detail.venueEvents.suspended', 'x')).toBe(label);
    });

    it('maps suspendedForDate from the payload and defaults to null', () => {
        const base = { title: 'Jazz', recurrence: 'weekly', weekday: 4, startTime: '21:00' };
        const mapped = events([
            { ...base, id: 'a', suspendedForDate: '2026-12-24' },
            { ...base, id: 'b', suspendedForDate: null },
            { ...base, id: 'c' }
        ]);

        expect(mapped.map((e) => [e.id, e.suspendedForDate])).toEqual([
            ['a', '2026-12-24'],
            ['b', null],
            ['c', null]
        ]);
    });
});
