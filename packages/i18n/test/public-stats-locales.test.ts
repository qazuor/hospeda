/**
 * HOS-3217: the `public-stats` namespace has the same keys in es, en and pt, no
 * empty value, and the same `{{placeholders}}` in every locale.
 */

import { describe, expect, it } from 'vitest';
import en from '../src/locales/en/public-stats.json';
import es from '../src/locales/es/public-stats.json';
import pt from '../src/locales/pt/public-stats.json';

function flatten(node: unknown, prefix = ''): Record<string, string> {
    if (typeof node === 'string') return { [prefix]: node };
    return Object.entries(node as Record<string, unknown>).reduce<Record<string, string>>(
        (acc, [key, value]) => ({ ...acc, ...flatten(value, prefix ? `${prefix}.${key}` : key) }),
        {}
    );
}

const placeholders = (text: string): string[] => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
const flat = { es: flatten(es), en: flatten(en), pt: flatten(pt) };

describe('public-stats locales', () => {
    it('carries the same keys in the three locales', () => {
        const keys = Object.keys(flat.es).sort();
        expect(Object.keys(flat.en).sort()).toEqual(keys);
        expect(Object.keys(flat.pt).sort()).toEqual(keys);
        expect(keys.length).toBeGreaterThan(60);
    });

    it('has no empty value', () => {
        for (const [locale, entries] of Object.entries(flat)) {
            for (const [key, value] of Object.entries(entries)) {
                expect(value.trim(), `${locale}:${key}`).not.toBe('');
            }
        }
    });

    it('uses the same placeholders in every locale', () => {
        for (const [key, value] of Object.entries(flat.es)) {
            expect(placeholders(flat.en[key] ?? ''), key).toEqual(placeholders(value));
            expect(placeholders(flat.pt[key] ?? ''), key).toEqual(placeholders(value));
        }
    });

    it('names every metric card (13 public + 7 detailed-mode, HOS-3225) and all 4 scopes', () => {
        expect(Object.keys(es.cards).sort()).toEqual([
            'bounceRate',
            'browsers',
            'channels',
            'cities',
            'contactClicks',
            'countries',
            'devices',
            'inquiries',
            'operatingSystems',
            'pages',
            'pageviews',
            'publishedListings',
            'publishedListingsByType',
            'publishedReviews',
            'regions',
            'seasonality',
            'topCategories',
            'topDestinations',
            'visitors',
            'visits'
        ]);
        expect(Object.keys(es.verticals).sort()).toEqual([
            'accommodation',
            'all',
            'experience',
            'venue'
        ]);
        expect(Object.keys(es.ranges)).toHaveLength(7);
    });
});
