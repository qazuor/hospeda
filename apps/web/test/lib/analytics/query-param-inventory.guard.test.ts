/**
 * @file query-param-inventory.guard.test.ts
 * @description HOS-3216: every query param the web reads must be a DECISION.
 * Either the sanitizer strips it before Umami sees it, or it is on the allowed
 * list below with a one-line reason. A new param fails this test until someone
 * chooses, so a credential or free text cannot start reaching Umami by accident.
 */

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sanitizeTrackedUrl } from '@/lib/analytics/sanitize-tracked-url';

/** Params that may reach Umami, each with why that is fine. */
const ALLOWED: Readonly<Record<string, string>> = {
    f: 'image proxy: output format enum',
    h: 'image proxy: height number',
    w: 'image proxy: width number',
    includeReads: 'list flag written by an account filter',
    locale: 'public locale code',
    outcome: 'enum: result of a finished flow',
    poiId: 'public point-of-interest id',
    poiSlug: 'public point-of-interest slug',
    radius: 'map search radius number',
    rango: 'public stats page: preset range enum (HOS-3217)',
    source: 'enum: where a link or widget came from',
    vertical: 'public stats page: vertical scope enum (HOS-3217)',
    adults: 'search filter: party size',
    amenities: 'listing filter: catalog slugs',
    attractions: 'listing filter: catalog slugs',
    back: 'enum key of a not-found back link',
    bookmarksPage: 'pagination number',
    callbackUrl: 'stripped anyway; listed because the sanitizer also covers it',
    category: 'listing filter: catalog slug',
    checkIn: 'search filter: date',
    checkOut: 'search filter: date',
    children: 'search filter: party size',
    create: 'flag `1` that opens the create flow',
    currency: 'search filter: currency code, only in the fragment of a listing (HOS-55)',
    cursor: 'pagination cursor, opaque list position',
    destinationId: 'listing filter: public destination id',
    destinationIds: 'listing filter: public destination ids',
    entityType: 'enum of the reviewed entity kind',
    features: 'listing filter: catalog slugs',
    filtro: 'enum filter of an account list',
    image: 'og-image generator input (server endpoint, not a navigated page)',
    includeNoPrice: 'listing filter flag',
    includeNoReviews: 'listing filter flag',
    includeUnpriced: 'listing filter flag',
    isFeatured: 'listing filter flag',
    isFree: 'listing filter flag',
    kind: 'enum of a notice kind',
    listing: 'own listing id (identifier, not a credential)',
    maxPrice: 'listing filter: price',
    minBathrooms: 'listing filter',
    minBedrooms: 'listing filter',
    minGuests: 'search filter: party size, only in the fragment of a listing (HOS-55)',
    minPrice: 'listing filter: price',
    minRating: 'listing filter',
    page: 'pagination number',
    para: 'enum: help audience',
    partner: 'partner id for the claim flow (the credential is `claim`, stripped)',
    priceRange: 'listing filter',
    provider: 'enum: payment or auth provider name',
    publishedAfter: 'listing filter: date',
    publishedBefore: 'listing filter: date',
    q: 'public search term, normal analytics (kept on purpose)',
    rating: 'listing filter',
    reason: 'enum: why a flow ended',
    recibo: 'own receipt id (the credential is `t`, stripped)',
    seed: 'og-image generator input (server endpoint, not a navigated page)',
    sortBy: 'list sort key',
    sortOrder: 'list sort direction',
    startDateAfter: 'events filter: date',
    startDateBefore: 'events filter: date',
    subscription: 'own subscription id',
    subtitle: 'og-image generator input (server endpoint, not a navigated page)',
    tab: 'enum: active tab',
    tagline: 'og-image generator input (server endpoint, not a navigated page)',
    type: 'listing filter: enum type',
    types: 'listing filter: enum types',
    unitId: 'own unit id, from a calendar email or from Google (identifier, not a credential, HOS-55)',
    v: 'video id read from a third-party URL, never from ours',
    when: 'events filter: date keyword',
    calendarSync: 'flag that opens the calendar sync panel',
    interval: 'enum: billing interval',
    scope: 'OAuth scope list (no secret)',
    client_id: 'OAuth public client id'
};

const WEB_ROOT = resolve(import.meta.dirname, '../../..');

function readParams(): readonly string[] {
    const out = execFileSync(
        'git',
        [
            'grep',
            '-h',
            '-o',
            '-E',
            `\\b(searchParams|params|urlParams|sp|usp|raw|query)\\??\\.(get|has|getAll|set|append)\\(\\s*['"][^'"]+['"]`,
            '--',
            'src',
            '../../packages/feedback/src'
        ],
        { cwd: WEB_ROOT, encoding: 'utf8' }
    );
    const names = new Set<string>();
    for (const line of out.split('\n')) {
        const m = line.match(/\(\s*['"]([^'"]+)['"]$/);
        // Skip template placeholders like `${key}` (dynamic helper, not a literal param).
        if (m?.[1] && !m[1].includes('$')) names.add(m[1]);
    }
    // The FAQ prefill reads its first param through a constant.
    names.add('pregunta');
    return [...names].sort();
}

const isStripped = (name: string): boolean =>
    sanitizeTrackedUrl({ url: `/es/x/?${name}=SECRET` }) === '/es/x/';

describe('query param inventory (HOS-3216)', () => {
    const params = readParams();

    it('finds the params the web reads', () => {
        expect(params.length).toBeGreaterThan(40);
        expect(params).toContain('token');
        expect(params).toContain('q');
    });

    it('every param is either stripped by the sanitizer or explicitly allowed', () => {
        const undecided = params.filter((p) => !isStripped(p) && !(p in ALLOWED));
        expect(
            undecided,
            `Decide these query params: strip them in sanitize-tracked-url.ts or add them to ALLOWED with a reason: ${undecided.join(', ')}`
        ).toEqual([]);
    });

    it('no allowed param is also a credential the sanitizer strips (list stays honest)', () => {
        const stale = Object.keys(ALLOWED).filter((p) => isStripped(p) && p !== 'callbackUrl');
        expect(stale).toEqual([]);
    });

    it('the allowed list has no param the web stopped reading', () => {
        const unused = Object.keys(ALLOWED).filter((p) => !params.includes(p));
        expect(unused).toEqual([]);
    });
});
