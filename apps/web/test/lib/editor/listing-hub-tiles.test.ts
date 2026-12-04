/**
 * @file listing-hub-tiles.test.ts
 * @description HOS-2756 AC-29 (config side): every tile of the listing hub
 * resolves to an existing section route of its vertical.
 */

import { describe, expect, it } from 'vitest';
import {
    ACCOMMODATION_EDITOR_REGISTRY,
    buildAccommodationEditorVisibility
} from '@/lib/editor/accommodation-editor-sections';
import {
    buildEditorSectionPath,
    type EditorRegistry,
    getVisibleEditorSections
} from '@/lib/editor/editor-registry';
import { buildListingEditorRegistry } from '@/lib/editor/listing-editor-registry';
import { LISTING_HUB_TILES, type ListingHubVertical } from '@/lib/editor/listing-hub-tiles';

const REGISTRIES: Readonly<Record<ListingHubVertical, EditorRegistry>> = {
    accommodation: ACCOMMODATION_EDITOR_REGISTRY,
    venue: buildListingEditorRegistry({ vertical: 'venue', sectionStates: {} }),
    experience: buildListingEditorRegistry({ vertical: 'experience', sectionStates: {} })
};

const EXPECTED_SLUGS: Readonly<Record<ListingHubVertical, readonly string[]>> = {
    accommodation: ['datos', 'fotos', 'capacidad-precio', 'calendario', 'ubicacion', 'contacto'],
    venue: ['datos', 'fotos', 'horarios', 'carta', 'menu-del-dia', 'contacto'],
    experience: ['datos', 'fotos', 'precio', 'punto-de-encuentro', 'horarios', 'contacto']
};

describe('LISTING_HUB_TILES', () => {
    for (const vertical of ['accommodation', 'venue', 'experience'] as const) {
        describe(vertical, () => {
            const registry = REGISTRIES[vertical];
            const visible = getVisibleEditorSections({
                registry,
                visibility: buildAccommodationEditorVisibility({ hasTranslations: true })
            });

            it('has exactly six tiles with unique sections', () => {
                const ids = LISTING_HUB_TILES[vertical].map((tile) => tile.sectionId);
                expect(ids).toHaveLength(6);
                expect(new Set(ids).size).toBe(6);
            });

            it('resolves every tile to an existing section route', () => {
                const slugs = LISTING_HUB_TILES[vertical].map((tile) => {
                    const section = visible.find((entry) => entry.id === tile.sectionId);
                    expect(section, `${vertical} tile ${tile.sectionId}`).toBeDefined();
                    return section
                        ? buildEditorSectionPath({ registry, entityId: 'x', section })
                              .split('/')
                              .pop()
                        : undefined;
                });
                expect(slugs).toEqual(EXPECTED_SLUGS[vertical]);
            });
        });
    }
});
