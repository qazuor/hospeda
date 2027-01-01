/**
 * @file listing-hub-model.test.ts
 * @description HOS-2756 AC-28 (block order), AC-29 (N) and AC-30 (no inbox row
 * for a venue) over the pure listing hub model.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    ACCOMMODATION_EDITOR_REGISTRY,
    buildAccommodationEditorVisibility
} from '@/lib/editor/accommodation-editor-sections';
import { buildListingEditorRegistry } from '@/lib/editor/listing-editor-registry';
import {
    buildListingHubModel,
    LISTING_HUB_BLOCK_ORDER,
    LISTING_HUB_INBOX_PATH
} from '@/lib/editor/listing-hub-model';

const P = PermissionEnum;
const venueRegistry = buildListingEditorRegistry({ vertical: 'venue', sectionStates: {} });
const experienceRegistry = buildListingEditorRegistry({
    vertical: 'experience',
    sectionStates: {}
});

const OWNER_PERMISSIONS = [
    P.CONVERSATION_VIEW_OWN,
    P.OWNER_PROMOTION_VIEW_OWN,
    P.ACCOMMODATION_CREATE,
    P.VENUE_EDIT_OWN,
    P.EXPERIENCE_EDIT_OWN
];

const base = {
    locale: 'es',
    entityId: 'abc',
    statuses: {},
    permissions: OWNER_PERMISSIONS,
    viewerOwnsListing: true,
    hasNotices: false
} as const;

const accommodation = (over: Partial<Parameters<typeof buildListingHubModel>[0]> = {}) =>
    buildListingHubModel({
        ...base,
        vertical: 'accommodation',
        registry: ACCOMMODATION_EDITOR_REGISTRY,
        visibilityAnswers: buildAccommodationEditorVisibility({ hasTranslations: true }),
        ...over
    });
const venue = (over: Partial<Parameters<typeof buildListingHubModel>[0]> = {}) =>
    buildListingHubModel({ ...base, vertical: 'venue', registry: venueRegistry, ...over });
const experience = (over: Partial<Parameters<typeof buildListingHubModel>[0]> = {}) =>
    buildListingHubModel({
        ...base,
        vertical: 'experience',
        registry: experienceRegistry,
        ...over
    });

describe('buildListingHubModel: block order (AC-28)', () => {
    it('renders the three blocks in order for every vertical', () => {
        for (const model of [accommodation(), venue(), experience()]) {
            expect(model.blockOrder).toEqual(['toAttend', 'editListing', 'tools']);
        }
        expect(LISTING_HUB_BLOCK_ORDER).toEqual(['toAttend', 'editListing', 'tools']);
    });

    it('offers six tiles per vertical and a link to the public page once published', () => {
        const published = { publicationStatus: 'PUBLISHED', slug: 'mi-ficha' } as const;
        for (const model of [accommodation(published), venue(published), experience(published)]) {
            expect(model.editListing.tiles).toHaveLength(6);
            expect(model.header.publicUrl).toContain('mi-ficha');
        }
    });

    it('gives no public link to a listing that is not published', () => {
        expect(
            accommodation({ publicationStatus: 'DRAFT', slug: 'x' }).header.publicUrl
        ).toBeUndefined();
    });
});

describe('buildListingHubModel: section count N (AC-29)', () => {
    it('equals the number of sections the vertical offers', () => {
        expect(accommodation().editListing.sectionCount).toBe(
            ACCOMMODATION_EDITOR_REGISTRY.sections.length
        );
        expect(venue().editListing.sectionCount).toBe(venueRegistry.sections.length);
        expect(experience().editListing.sectionCount).toBe(experienceRegistry.sections.length);
    });

    it('hands the full list a registry with the same N sections and no unanswered keys', () => {
        const { listRegistry, sectionCount } = accommodation().editListing;
        expect(listRegistry.sections).toHaveLength(sectionCount);
        expect(listRegistry.sections.every((section) => section.visibilityKey === undefined)).toBe(
            true
        );
    });

    it('leaves out a conditional section whose condition does not hold', () => {
        const without = accommodation({
            visibilityAnswers: buildAccommodationEditorVisibility({ hasTranslations: false })
        });
        expect(without.editListing.sectionCount).toBe(
            ACCOMMODATION_EDITOR_REGISTRY.sections.length - 1
        );
    });

    it('drops a tile whose section the registry does not offer, instead of linking it', () => {
        const hidden = buildListingEditorRegistry({
            vertical: 'venue',
            sectionStates: { menu: { state: 'absent' } }
        });
        const model = venue({ registry: hidden });
        expect(model.editListing.tiles.map((tile) => tile.sectionId)).not.toContain('menu');
        expect(model.editListing.tiles).toHaveLength(5);
        expect(model.editListing.sectionCount).toBe(hidden.sections.length);
    });

    it('hands a plan-locked tile the same lock line the section list shows', () => {
        const model = venue({
            statuses: {
                menu: {
                    labelKey: 'listing.owner.editor.hub.status.lockedEmpty',
                    tone: 'locked'
                }
            }
        });
        const tile = model.editListing.tiles.find((entry) => entry.sectionId === 'menu');
        expect(tile?.lock?.labelKey).toBe('listing.owner.editor.hub.status.lockedEmpty');
    });
});

describe('buildListingHubModel: Para atender (AC-30)', () => {
    it('shows the inbox and unanswered-reviews rows, without a count, for an accommodation owner', () => {
        const rows = accommodation().toAttend.rows;
        expect(rows.map((row) => row.id)).toEqual(['ownerMessages', 'reviewsToAnswer']);
        expect(rows[0]?.href).toContain(LISTING_HUB_INBOX_PATH);
        expect(rows[1]?.href).toBe('/es/mi-cuenta/resenas-recibidas/?filtro=sin-responder');
        for (const row of rows) expect(Object.keys(row)).not.toContain('count');
    });

    it('gates the reviews row like the received-reviews nav entry, not like the inbox', () => {
        const ids = (permissions: readonly string[]) =>
            accommodation({ permissions }).toAttend.rows.map((row) => row.id);
        expect(ids([P.CONVERSATION_VIEW_OWN])).toEqual(['ownerMessages']);
        expect(ids([P.ACCOMMODATION_CREATE])).toEqual(['reviewsToAnswer']);
    });

    it.each([
        ['venue', venue],
        ['experience', experience]
    ] as const)('shows the inbox and this listing reviews for a %s owner (P-003)', (vertical, build) => {
        const { rows } = build().toAttend;
        expect(rows.map((row) => row.id)).toEqual(['ownerMessages', 'reviewsToAnswer']);
        expect(rows[0]?.href).toContain(LISTING_HUB_INBOX_PATH);
        expect(rows[1]?.href).toBe(
            `/es/mi-cuenta/comercio/${vertical}/abc/resenas/?filtro=sin-responder`
        );
    });

    it('gates a venue reviews row by the venue area and hides both rows from staff', () => {
        expect(venue({ permissions: [P.EXPERIENCE_EDIT_OWN] }).toAttend.rows).toEqual([]);
        expect(venue({ viewerOwnsListing: false }).toAttend.rows).toEqual([]);
    });

    it('hides the inbox row from someone who cannot open the inbox', () => {
        expect(accommodation({ permissions: [] }).toAttend.rows).toEqual([]);
    });

    it('hides the owner-only rows from staff editing a listing they do not own', () => {
        const model = accommodation({ viewerOwnsListing: false });
        expect(model.toAttend.rows).toEqual([]);
        // The QR is this listing's QR, whoever is editing it.
        expect(model.tools.map((row) => row.id)).toContain('qr');
        expect(model.tools.map((row) => row.id)).toContain('badge');
    });

    it('is empty only when there is neither a row nor a notice', () => {
        expect(venue({ permissions: [] }).toAttend.isEmpty).toBe(true);
        expect(venue({ permissions: [], hasNotices: true }).toAttend.isEmpty).toBe(false);
        expect(accommodation().toAttend.isEmpty).toBe(false);
    });
});

describe('buildListingHubModel: Herramientas', () => {
    const ids = (model: ReturnType<typeof accommodation>) => model.tools.map((tool) => tool.id);

    it('lists QR, promotions and the host panel for an accommodation', () => {
        const model = accommodation();
        expect(ids(model)).toEqual(['qr', 'badge', 'promotions', 'dashboard']);
        expect(model.tools[0]?.href).toContain('/mi-cuenta/propiedades/abc/codigo-qr');
    });

    it('points a venue to its reservations panel, its own promotions section and its board', () => {
        const model = venue();
        expect(ids(model)).toEqual([
            'qr',
            'badge',
            'reviews',
            'reservations',
            'promotions',
            'dashboard'
        ]);
        expect(model.tools[3]?.href).toContain('/mi-cuenta/comercio/venue/abc/reservas');
        expect(model.tools[4]?.href).toContain('/mi-cuenta/comercio/venue/abc/editar/promociones');
        expect(model.tools[5]?.href).toContain('tablero-locales');
    });

    it('offers the reservations panel only to the owner of a venue (HOS-2275)', () => {
        expect(ids(venue({ viewerOwnsListing: false }))).not.toContain('reservations');
    });

    it('offers no reservations panel to an accommodation (HOS-2275)', () => {
        expect(ids(accommodation())).not.toContain('reservations');
    });

    it('offers the departure reservations only to the owner of an experience (HOS-1040)', () => {
        expect(ids(experience({ viewerOwnsListing: false }))).not.toContain('reservations');
    });

    it('points an experience to its own promotions section and its board (HOS-2705)', () => {
        const model = experience();
        expect(ids(model)).toEqual([
            'qr',
            'badge',
            'reviews',
            'reservations',
            'promotions',
            'dashboard'
        ]);
        expect(model.tools[3]?.href).toContain('/mi-cuenta/comercio/experience/abc/reservas');
        expect(model.tools[4]?.href).toContain(
            '/mi-cuenta/comercio/experience/abc/editar/promociones'
        );
        expect(model.tools[5]?.href).toContain('tablero-experiencias');
    });

    it.each([
        ['venue', venue],
        ['experience', experience]
    ] as const)('links a %s to its own per-listing reviews page, unfiltered (HOS-2707)', (vertical, build) => {
        const reviews = build().tools.find((tool) => tool.id === 'reviews');
        expect(reviews?.href).toBe(`/es/mi-cuenta/comercio/${vertical}/abc/resenas/`);
        expect(reviews?.labelKey).toBe('account.hub.tool.reviews');
    });

    it.each([
        ['accommodation', accommodation, '/mi-cuenta/propiedades/abc/badge'],
        ['venue', venue, '/mi-cuenta/comercio/venue/abc/badge'],
        ['experience', experience, '/mi-cuenta/comercio/experience/abc/badge']
    ] as const)('links a %s to its own badge page (HOS-3095)', (_vertical, build, path) => {
        const badge = build().tools.find((tool) => tool.id === 'badge');
        expect(badge?.href).toContain(path);
        expect(badge?.labelKey).toBe('account.hub.tool.badge');
    });

    it('does not add a reviews tool to an accommodation: it answers in «Reseñas recibidas»', () => {
        expect(ids(accommodation())).not.toContain('reviews');
    });

    it('hides the reviews tool from staff editing somebody else listing: the reply routes answer 404 to them', () => {
        expect(ids(venue({ viewerOwnsListing: false }))).not.toContain('reviews');
        expect(ids(experience({ viewerOwnsListing: false }))).not.toContain('reviews');
    });

    it('drops the tools the person has no permission for, keeping the QR and the badge', () => {
        expect(ids(accommodation({ permissions: [] }))).toEqual(['qr', 'badge']);
    });
});

describe('per-listing reviews page honours the hub link (P-007)', () => {
    it('reads ?filtro=sin-responder and hands it to the panel', () => {
        const page = readFileSync(
            resolve(
                __dirname,
                '../../../src/pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/resenas.astro'
            ),
            'utf8'
        );
        expect(page).toContain('readReviewsInitialFilter({ url: Astro.url })');
        expect(page).toContain('initialFilter={initialFilter}');
    });
});

describe('buildListingHubModel: the inbox row names who writes', () => {
    it.each([
        ['accommodation', accommodation, 'account.hub.messages'],
        ['venue', venue, 'listing.owner.messages.title.venue'],
        ['experience', experience, 'listing.owner.messages.title.experience']
    ] as const)('%s', (_vertical, build, labelKey) => {
        const keys = build().toAttend.rows.map((row) => row.labelKey);

        expect(keys).toContain(labelKey);
    });
});
