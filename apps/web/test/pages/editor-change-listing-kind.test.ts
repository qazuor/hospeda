/** Source guard of how the basic data page mounts "change what I chose" (HOS-55). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/mi-cuenta/propiedades/[id]/editar/datos.astro'),
    'utf8'
);
/** The element of the island, from its tag to its self-closing end. */
const island = source.match(/<ChangeListingKind\b[^>]*\/>/)?.[0] ?? '';

describe('editar/datos: change what I chose', () => {
    it('mounts the island with what the listing is today', () => {
        expect(island).toContain('locale={locale}');
        expect(island).toContain('accommodationId={accommodationId}');
        expect(island).toContain('family={data.accommodation.family}');
        expect(island).toContain('unitNoun={data.accommodation.unitNoun}');
        expect(island).toContain('type={data.accommodation.type}');
        expect(island).toContain('publicationStatus={data.accommodation.publicationStatus}');
        expect(island).toContain('client:load');
    });

    it('mounts it only for the owner of the listing', () => {
        expect(source).toMatch(/\{viewer\.ownsListing && \(\s*<ChangeListingKind\b/);
    });
});
