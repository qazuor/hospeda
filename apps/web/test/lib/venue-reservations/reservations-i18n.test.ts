/**
 * @file reservations-i18n.test.ts
 * @description i18n of venue reservations (HOS-2275): `venue.reservations.*`,
 * `account.venueReservations.*` and the stable API reasons exist in es, en and pt with the
 * same keys; en and pt are real translations; and every literal key the islands name
 * resolves in the Spanish catalog.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { VENUE_RESERVATION_REASONS } from '@repo/schemas';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../../../..');
type Json = { readonly [key: string]: string | Json };

function load({ locale, file }: { readonly locale: string; readonly file: string }): Json {
    return JSON.parse(
        readFileSync(resolve(ROOT, `packages/i18n/src/locales/${locale}/${file}.json`), 'utf8')
    ) as Json;
}

function flatten({
    node,
    prefix = ''
}: {
    readonly node: Json;
    readonly prefix?: string;
}): Record<string, string> {
    return Object.entries(node).reduce<Record<string, string>>((acc, [key, value]) => {
        const path = prefix ? `${prefix}.${key}` : key;
        if (typeof value === 'string') acc[path] = value;
        else Object.assign(acc, flatten({ node: value, prefix: path }));
        return acc;
    }, {});
}

/** Every flattened key of the three subtrees this feature owns, per locale. */
function subtree({ locale }: { readonly locale: string }): Record<string, string> {
    const venue = flatten({
        node: load({ locale, file: 'venue' }).reservations as Json,
        prefix: 'venue.reservations'
    });
    const account = flatten({
        node: load({ locale, file: 'account' }).venueReservations as Json,
        prefix: 'account.venueReservations'
    });
    const reasons = Object.fromEntries(
        Object.values(VENUE_RESERVATION_REASONS).map((reason) => [
            `common.apiError.${reason}`,
            (load({ locale, file: 'common' }).apiError as Record<string, string>)[reason] ?? ''
        ])
    );
    return { ...venue, ...account, ...reasons };
}

describe('venue reservation i18n', () => {
    const es = subtree({ locale: 'es' });

    it('has a non-empty Spanish text for every key', () => {
        expect(Object.keys(es).length).toBeGreaterThan(100);
        for (const [key, value] of Object.entries(es)) {
            expect(value, key).not.toBe('');
        }
    });

    it.each(['en', 'pt'] as const)('%s has exactly the same keys as es', (locale) => {
        const other = subtree({ locale });
        expect(Object.keys(other).sort()).toEqual(Object.keys(es).sort());
    });

    it('keeps every {{param}} of the Spanish text in en and pt', () => {
        for (const locale of ['en', 'pt'] as const) {
            const other = subtree({ locale });
            for (const [key, value] of Object.entries(es)) {
                const params = [...value.matchAll(/\{\{(\w+)\}\}/g)]
                    .map((match) => match[1])
                    .sort();
                const translated = [...(other[key] ?? '').matchAll(/\{\{(\w+)\}\}/g)]
                    .map((match) => match[1])
                    .sort();
                expect(translated, `${locale}:${key}`).toEqual(params);
            }
        }
    });

    it('says the request promise in the three languages', () => {
        expect(es['venue.reservations.requestNotice']).toBe(
            'Es una solicitud. El local te responde en hasta 24 horas.'
        );
        expect(subtree({ locale: 'en' })['venue.reservations.requestNotice']).toContain('24 hours');
        expect(subtree({ locale: 'pt' })['venue.reservations.requestNotice']).toContain('24 horas');
    });

    it('names a word for every reservation status', () => {
        for (const status of [
            'REQUESTED',
            'CONFIRMED',
            'REJECTED',
            'EXPIRED',
            'CANCELLED_BY_GUEST',
            'CANCELLED_BY_VENUE',
            'CHECKED_IN',
            'NO_SHOW'
        ]) {
            expect(es[`venue.reservations.status.${status}`], status).toBeTruthy();
        }
    });
});

describe('keys named by the reservation islands', () => {
    const es = subtree({ locale: 'es' });
    const FILES = [
        'apps/web/src/components/venue/reservations/VenueReservationButton.client.tsx',
        'apps/web/src/components/account/reservations/VenueReservationsPanel.client.tsx',
        'apps/web/src/components/account/reservations/VenueReservationSettingsForm.client.tsx',
        'apps/web/src/components/account/reservations/MyReservationsList.client.tsx'
    ];

    it.each(FILES)('%s only names keys that exist', (file) => {
        const source = readFileSync(resolve(ROOT, file), 'utf8');
        const literals = [
            ...source.matchAll(
                /'((?:venue\.reservations|account\.venueReservations)\.[A-Za-z.]+)'/g
            )
        ].map((match) => match[1] as string);
        expect(literals.length).toBeGreaterThan(0);
        for (const key of literals) {
            const exists = key in es || `${key}_other` in es;
            expect(exists, key).toBe(true);
        }
    });
});
