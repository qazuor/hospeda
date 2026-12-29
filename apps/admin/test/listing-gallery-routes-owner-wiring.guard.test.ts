/**
 * HOS-2785: the venue and experience gallery routes must hand the listing's
 * `ownerId` to `ListingGalleryManager`. Without it the manager cannot tell a
 * foreign listing from an own one, goes back to sending a moderation verdict
 * the API refuses (403), and the pending-approval notice never shows. The
 * component tests cannot see this wiring, so it is pinned at source level.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const routes = [
    { vertical: 'venue', file: 'catalogo/comer-y-salir/$id_.gallery.tsx' },
    { vertical: 'experience', file: 'catalogo/experiencias/$id_.gallery.tsx' }
] as const;

describe('HOS-2785 gallery routes pass the listing owner to the manager', () => {
    for (const { vertical, file } of routes) {
        it(`${vertical} gallery route passes entityOwnerId from the entity query`, () => {
            const source = readFileSync(
                join(import.meta.dirname, '../src/routes/_authed', file),
                'utf8'
            );
            expect(source).toContain('<ListingGalleryManager');
            expect(source).toContain(`entityOwnerId={${vertical}?.ownerId}`);
        });
    }
});
