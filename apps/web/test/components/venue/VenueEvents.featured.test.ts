/**
 * @file VenueEvents.featured.test.ts
 * @description HOS-2279: the «Destacado» mark on the events of a featured venue.
 *
 * `.astro` cannot be rendered in Vitest, so the template is read as source (same
 * approach as `VenueEvents.ticket.test.ts`), while the data path (API payload to
 * `VenueEvent`) and the label per locale run for real.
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

const rawEvent = (over: Record<string, unknown>) => ({
    id: 'e1',
    title: 'Jazz',
    recurrence: 'weekly',
    weekday: 4,
    startTime: '21:00',
    ...over
});

const events = (raw: Record<string, unknown>[]) =>
    toVenueDetailPageProps({ item: { slug: 'v', name: 'V', venueEvents: raw } }).venueEvents ?? [];

describe('VenueEvents featured badge (HOS-2279)', () => {
    it('renders the badge only behind event.isFeatured', () => {
        expect(source).toContain('{event.isFeatured && (');
        expect(source).toContain('data-venue-event-featured');
    });

    it('takes its label from venue.events.featured, never a literal or a plan name', () => {
        expect(source).toContain("t('venue.events.featured'");
        const badge = source.slice(
            source.indexOf('{event.isFeatured && ('),
            source.indexOf('</span>', source.indexOf('{event.isFeatured && ('))
        );
        expect(badge).not.toMatch(/premium|pro\b|plan/i);
    });

    it('does not re-sort the agenda: the API orders it featured-first (HOS-2288) and the list keeps that order', () => {
        expect(source).not.toMatch(/\.sort\(/);
    });

    it.each([
        ['es', 'Destacado'],
        ['en', 'Featured'],
        ['pt', 'Destaque']
    ] as const)('labels the badge in %s', (locale, label) => {
        const { t } = createTranslations(locale);
        expect(t('venue.events.featured', 'x')).toBe(label);
    });

    it('maps isFeatured from the API payload and defaults to false', () => {
        const mapped = events([
            rawEvent({ id: 'a', isFeatured: true }),
            rawEvent({ id: 'b', isFeatured: false }),
            rawEvent({ id: 'c' }),
            rawEvent({ id: 'd', isFeatured: 'true' })
        ]);

        expect(mapped.map((e) => [e.id, e.isFeatured])).toEqual([
            ['a', true],
            ['b', false],
            ['c', false],
            ['d', false]
        ]);
    });
});
