import {
    type CommercialProposalContent,
    type CommercialProposalDraftInput,
    UNLIMITED_LIMIT_VALUE,
    VerticalEnum
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { ProposalCatalog } from '../../../src/services/commercial-proposal/commercial-proposal.ports.js';
import { buildProposalCatalog } from '../../../src/services/commercial-proposal/proposal-catalog.js';
import { validateProposalDraft } from '../../../src/services/commercial-proposal/proposal-content.validation.js';
import {
    catalog,
    complement,
    draft,
    EVENTS_ENABLER,
    EVENTS_PACK,
    FEATURED,
    line,
    PHOTOS,
    RETIRED_ADDON,
    refusal,
    stored,
    storedLine
} from './proposal-draft.fixtures.js';

const REASON = 'PROPOSAL_COMPLEMENT_NOT_ALLOWED';

const TODAY = catalog({
    complements: [
        complement(),
        complement({
            addonVersionId: FEATURED,
            entitlements: [{ key: 'featured_listing', quota: null }],
            limits: [],
            allowsQuantity: false
        }),
        complement({
            addonVersionId: EVENTS_ENABLER,
            entitlements: [{ key: 'manage_venue_events', quota: null }],
            limits: [],
            allowsQuantity: false
        }),
        complement({
            addonVersionId: EVENTS_PACK,
            limits: [{ key: 'max_venue_active_events', value: 5 }]
        })
    ]
});

type Chosen = CommercialProposalDraftInput['lines'][number]['complements'];

function check(
    complements: Chosen,
    overrides: Partial<CommercialProposalDraftInput['lines'][number]> = {},
    previous: CommercialProposalContent | null = null,
    today: ProposalCatalog = TODAY
) {
    const input = draft({ lines: [line({ complements, ...overrides })] });
    return refusal(() => validateProposalDraft({ input, stored: previous, catalog: today }));
}

const one = (addonVersionId: string, quantity = 1) => ({ addonVersionId, quantity });
const storedAddon = (addonVersionId: string, quantity = 1) =>
    stored(
        storedLine({
            complements: [{ addonId: PHOTOS, addonVersionId, slug: 's', name: 'n', quantity }]
        })
    );

describe('complement eligibility', () => {
    it('refuses an add-on the catalog does not offer to the vertical', () => {
        expect(check([one(PHOTOS), one(RETIRED_ADDON)])).toEqual({
            reason: REASON,
            path: 'lines.0.complements.1'
        });
    });

    it.each([
        ['scope USER', { scope: 'USER' }],
        ['another vertical', { compatibleVerticals: ['venue'] }],
        ['bound to one event', { entitlements: [{ key: 'featured_event', quota: null }] }]
    ])('refuses an add-on of %s, through the catalog that leaves it out', (_name, overrides) => {
        const today = buildProposalCatalog({
            planVersions: [
                {
                    ...TODAY.accommodation.plans[0]!,
                    vertical: 'accommodation',
                    role: null,
                    sellable: true,
                    current: true
                }
            ],
            addonVersions: [
                {
                    addonId: PHOTOS,
                    addonVersionId: PHOTOS,
                    slug: 's',
                    name: 'n',
                    scope: 'LISTING',
                    compatibleVerticals: ['accommodation'],
                    entitlements: [],
                    limits: [],
                    ...overrides
                }
            ]
        });

        expect(check([one(PHOTOS)], {}, null, today)).toEqual({
            reason: REASON,
            path: 'lines.0.complements.0'
        });
    });

    it('refuses the same add-on twice in a line', () => {
        expect(check([one(PHOTOS), one(PHOTOS)])?.path).toBe('lines.0.complements.1');
    });

    it.each([
        ['its stored quantity', 3],
        ['a smaller quantity', 2]
    ])('keeps a stored add-on no longer offered with %s', (_name, quantity) => {
        expect(check([one(RETIRED_ADDON, quantity)], {}, storedAddon(RETIRED_ADDON, 3))).toBeNull();
    });

    it('refuses more units of a stored add-on no longer offered', () => {
        expect(check([one(RETIRED_ADDON, 4)], {}, storedAddon(RETIRED_ADDON, 3))).toEqual({
            reason: REASON,
            path: 'lines.0.complements.0'
        });
    });

    it('refuses an add-on no longer offered that only another vertical had stored', () => {
        const previous = stored(
            storedLine(),
            storedLine({
                vertical: VerticalEnum.VENUE,
                complements: [
                    {
                        addonId: PHOTOS,
                        addonVersionId: RETIRED_ADDON,
                        slug: 's',
                        name: 'n',
                        quantity: 9
                    }
                ]
            })
        );

        expect(check([one(RETIRED_ADDON)], {}, previous)).toEqual({
            reason: REASON,
            path: 'lines.0.complements.0'
        });
    });
});

describe('complement capability', () => {
    it('refuses a pack without its capability', () => {
        expect(check([one(EVENTS_PACK)])).toEqual({
            reason: REASON,
            path: 'lines.0.complements.0'
        });
    });

    it('takes the capability from the line or from another complement', () => {
        expect(
            check([one(EVENTS_PACK)], {
                entitlements: [{ key: 'manage_venue_events', quota: null }]
            })
        ).toBeNull();
        expect(check([one(EVENTS_PACK), one(EVENTS_ENABLER)])).toBeNull();
    });

    it('does not count the capability an add-on grants to itself', () => {
        const today = catalog({
            complements: [
                complement({
                    addonVersionId: EVENTS_PACK,
                    entitlements: [{ key: 'manage_venue_events', quota: null }],
                    limits: [{ key: 'max_venue_active_events', value: 5 }],
                    allowsQuantity: false
                })
            ]
        });

        expect(check([one(EVENTS_PACK)], {}, null, today)?.reason).toBe(REASON);
    });

    it('still refuses a stored pack once its capability is removed from the line', () => {
        expect(check([one(EVENTS_PACK)], {}, storedAddon(EVENTS_PACK))?.reason).toBe(REASON);
    });

    it('lets a stored pack rely on a stored add-on that is no longer offered', () => {
        const previous = stored(
            storedLine({
                complements: [EVENTS_PACK, RETIRED_ADDON].map((addonVersionId) => ({
                    addonId: PHOTOS,
                    addonVersionId,
                    slug: 's',
                    name: 'n',
                    quantity: 1
                }))
            })
        );

        expect(check([one(EVENTS_PACK), one(RETIRED_ADDON)], {}, previous)).toBeNull();
    });
});

describe('complement quantity and unlimited cap', () => {
    it('refuses a quantity other than 1 when the add-on admits none', () => {
        expect(check([one(FEATURED, 2)])?.path).toBe('lines.0.complements.0');
        expect(check([one(FEATURED, 1)])).toBeNull();
    });

    it('accepts several units of an add-on that adds up', () => {
        expect(check([one(PHOTOS, 3)])).toBeNull();
    });

    const photos = (value: number) => ({
        limits: [{ key: 'max_photos_per_accommodation', value }]
    });

    it('refuses base plus quantity times value reaching unlimited', () => {
        expect(check([one(PHOTOS, 2)], photos(UNLIMITED_LIMIT_VALUE - 40))).toEqual({
            reason: REASON,
            path: 'lines.0.complements.0'
        });
        expect(check([one(PHOTOS, 2)], photos(UNLIMITED_LIMIT_VALUE - 41))).toBeNull();
    });

    it('adds up several add-ons raising the same limit', () => {
        const today = catalog({
            complements: [
                complement(),
                complement({ addonVersionId: EVENTS_PACK, limits: complement().limits })
            ]
        });
        const base = photos(UNLIMITED_LIMIT_VALUE - 30);

        expect(check([one(PHOTOS), one(EVENTS_PACK)], base, null, today)?.path).toBe(
            'lines.0.complements.1'
        );
    });

    it('accepts the cap when a source is already unlimited', () => {
        expect(check([one(PHOTOS, 2)], photos(UNLIMITED_LIMIT_VALUE))).toBeNull();
        const today = catalog({
            complements: [
                complement(),
                complement({
                    addonVersionId: EVENTS_PACK,
                    limits: [{ key: 'max_photos_per_accommodation', value: UNLIMITED_LIMIT_VALUE }]
                })
            ]
        });
        expect(check([one(PHOTOS), one(EVENTS_PACK)], {}, null, today)).toBeNull();
    });
});
