/**
 * @file venue-promotions-entry-page.test.ts
 * @description HOS-2770: the `/mi-cuenta/comercio/promociones/` entry page
 * only redirects. It cannot be rendered here (SSR with a session), so its
 * contract is asserted on the source, as the repo's page guards do.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    resolve(import.meta.dirname, '../../../src/pages/[lang]/mi-cuenta/comercio/promociones.astro'),
    'utf8'
);

describe('venue promotions entry page (HOS-2770)', () => {
    it('is gated by the venue area permission, never a role', () => {
        expect(source).toContain("guardPublisherArea({ astro: Astro, area: 'venue' })");
        expect(source).not.toMatch(/roles?\.includes/);
    });

    it('reads the owner venues and redirects through the shared resolver', () => {
        expect(source).toContain('fetchOwnerListings(');
        expect(source).toContain('resolveVenuePromotionsTarget({');
        expect(source).toContain('Astro.redirect(');
    });

    it('falls back to the venue list when the venues cannot be read', () => {
        expect(source).toContain('OwnerListingsUnavailableError');
        expect(source).toContain("ownerListPath({ vertical: 'venue' })");
    });

    it('never sends a venue owner to the accommodation promos page', () => {
        expect(source).not.toContain("'mi-cuenta/promociones'");
    });
});
