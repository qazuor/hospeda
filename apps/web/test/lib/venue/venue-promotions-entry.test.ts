/**
 * @file venue-promotions-entry.test.ts
 * @description HOS-2770: «Mis promociones» under «Comer y salir» opened the
 * ACCOMMODATION promos page (`/mi-cuenta/promociones/`), where a paying venue
 * owner read «Tu plan no incluye promociones». Venue promos live in each
 * venue's editor, so the entry resolves to that editor section, or to the venue
 * list when there is not exactly one venue to pick.
 */

import { PublicationStatusEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    EXPERIENCE_PROMOTIONS_ENTRY_PATH,
    resolveListingPromotionsTarget,
    resolveVenuePromotionsTarget,
    VENUE_PROMOTIONS_ENTRY_PATH
} from '@/lib/venue/venue-promotions-entry';

const venue = (id: string, publicationStatus = PublicationStatusEnum.PUBLISHED) =>
    ({ id, vertical: 'venue', publicationStatus }) as const;

describe('resolveVenuePromotionsTarget (HOS-2770)', () => {
    it('opens the promos section of the editor of the only venue', () => {
        // Act
        const target = resolveVenuePromotionsTarget({ listings: [venue('v-1')] });

        // Assert
        expect(target).toBe('mi-cuenta/comercio/venue/v-1/editar/promociones');
    });

    it('opens the venue list when the owner has more than one venue', () => {
        expect(resolveVenuePromotionsTarget({ listings: [venue('v-1'), venue('v-2')] })).toBe(
            'mi-cuenta/comercio?vertical=venue&aviso=promociones'
        );
    });

    it('opens the venue list when the owner has no venue yet', () => {
        expect(resolveVenuePromotionsTarget({ listings: [] })).toBe(
            'mi-cuenta/comercio?vertical=venue'
        );
    });

    it('ignores purged venues and experiences when counting', () => {
        // Arrange
        const listings = [
            venue('v-1'),
            venue('v-gone', PublicationStatusEnum.PURGED),
            {
                id: 'e-1',
                vertical: 'experience',
                publicationStatus: PublicationStatusEnum.PUBLISHED
            } as const
        ];

        // Act + Assert
        expect(resolveVenuePromotionsTarget({ listings })).toBe(
            'mi-cuenta/comercio/venue/v-1/editar/promociones'
        );
    });

    it('never resolves to the accommodation promos page', () => {
        for (const listings of [[], [venue('v-1')], [venue('v-1'), venue('v-2')]]) {
            expect(resolveVenuePromotionsTarget({ listings })).not.toBe('mi-cuenta/promociones');
        }
    });

    it('names the entry route the nav item points at', () => {
        expect(VENUE_PROMOTIONS_ENTRY_PATH).toBe('mi-cuenta/comercio/promociones');
    });
});

const experience = (id: string, publicationStatus = PublicationStatusEnum.PUBLISHED) =>
    ({ id, vertical: 'experience', publicationStatus }) as const;

describe('resolveListingPromotionsTarget for experiences (HOS-2705)', () => {
    it('opens the promos section of the editor of the only experience', () => {
        expect(
            resolveListingPromotionsTarget({
                vertical: 'experience',
                listings: [experience('e-1')]
            })
        ).toBe('mi-cuenta/comercio/experience/e-1/editar/promociones');
    });

    it('opens the experience list with zero or several experiences', () => {
        expect(resolveListingPromotionsTarget({ vertical: 'experience', listings: [] })).toBe(
            'mi-cuenta/comercio?vertical=experience'
        );
        expect(
            resolveListingPromotionsTarget({
                vertical: 'experience',
                listings: [experience('e-1'), experience('e-2')]
            })
        ).toBe('mi-cuenta/comercio?vertical=experience&aviso=promociones');
    });

    it('ignores purged experiences and venues when counting', () => {
        const listings = [
            experience('e-1'),
            experience('e-gone', PublicationStatusEnum.PURGED),
            venue('v-1')
        ];

        expect(resolveListingPromotionsTarget({ vertical: 'experience', listings })).toBe(
            'mi-cuenta/comercio/experience/e-1/editar/promociones'
        );
    });

    it('keeps the venue target blind to experiences', () => {
        expect(resolveVenuePromotionsTarget({ listings: [experience('e-1')] })).toBe(
            'mi-cuenta/comercio?vertical=venue'
        );
    });

    it('names the entry route the experience nav item points at', () => {
        expect(EXPERIENCE_PROMOTIONS_ENTRY_PATH).toBe(
            'mi-cuenta/comercio/promociones-experiencias'
        );
    });
});
