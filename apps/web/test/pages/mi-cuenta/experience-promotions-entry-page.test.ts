/**
 * @file experience-promotions-entry-page.test.ts
 * @description HOS-2705: `/mi-cuenta/comercio/promociones-experiencias/` only
 * redirects, like the venue entry. Asserted on the source, as the repo's page
 * guards do.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    resolve(
        import.meta.dirname,
        '../../../src/pages/[lang]/mi-cuenta/comercio/promociones-experiencias.astro'
    ),
    'utf8'
);

describe('experience promotions entry page (HOS-2705)', () => {
    it('is gated by the experience area permission, never a role', () => {
        expect(source).toContain("guardPublisherArea({ astro: Astro, area: 'experience' })");
        expect(source).not.toMatch(/roles?\.includes/);
    });

    it('reads the owner listings and redirects through the shared resolver', () => {
        expect(source).toContain('fetchOwnerListings(');
        expect(source).toContain("vertical: 'experience'");
        expect(source).toContain('resolveListingPromotionsTarget({');
        expect(source).toContain('Astro.redirect(');
    });

    it('falls back to the experience list when the listings cannot be read', () => {
        expect(source).toContain('OwnerListingsUnavailableError');
        expect(source).toContain("ownerListPath({ vertical: 'experience' })");
    });

    it('never sends an experience owner to the accommodation promos page', () => {
        expect(source).not.toContain("'mi-cuenta/promociones'");
    });
});
