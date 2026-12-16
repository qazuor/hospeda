/**
 * HOS-2925 - `list_promotions`: the promotions of the caller's listings, every
 * vertical through one read and one registry (AC-1 to AC-14, AC-18).
 *
 * The service-core services are spied (the real ownership gate and the real
 * `list_my_listings` scope run); the promotion service returns the rows each
 * test arranges.
 *
 * @module test/mcp/tools/promotion/list-promotions
 */

import {
    LifecycleStatusEnum,
    OWNER_PROMOTION_SCOPES,
    OwnerPromotionDiscountTypeEnum,
    OwnerPromotionEntityTypeEnum,
    PermissionEnum,
    PublicationStatusEnum,
    TouristAudienceEnum,
    VerticalEnum
} from '@repo/schemas';
import {
    AccommodationService,
    type Actor,
    ExperienceService,
    VenueService
} from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildToolInputJsonSchema } from '../../../../src/lib/mcp/bind-tool';
import { LISTING_TOOL_VERTICALS } from '../../../../src/mcp/tools/listing/listing-services';
import {
    LIST_PROMOTIONS_DEFAULT_PAGE_SIZE,
    ListPromotionsInputSchema,
    listPromotionsTool
} from '../../../../src/mcp/tools/promotion/list-promotions';
import { promotionToolService } from '../../../../src/mcp/tools/promotion/promotion-reader';
import { MCP_TOOL_DEFINITIONS } from '../../../../src/mcp/tools/registry';
import { MCP_RESULT_MAX_CHARS } from '../../../../src/mcp/tools/response-budget';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import { TOOL_NOT_FOUND_MESSAGE } from '../../../../src/mcp/tools/tool-errors';
import { injectClock } from '../../../../src/utils/clock';
import { env, validateApiEnv } from '../../../../src/utils/env';

const OWNER_ID = '1f2e3d4c-5b6a-4789-8abc-def012345678';
const OTHER_ID = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const ACC_ID = 'a1111111-1111-4111-8111-111111111111';
const ACC2_ID = 'a3333333-3333-4333-8333-333333333333';
const VEN_ID = 'b1111111-1111-4111-8111-111111111111';
const EXP_ID = 'c1111111-1111-4111-8111-111111111111';
const FOREIGN_ACC_ID = 'a2222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-09T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const context = { channel: 'mcp' } as const;
const site = () => env.HOSPEDA_SITE_URL.replace(/\/+$/, '');

const actorFor = (
    id: string,
    permissions: readonly PermissionEnum[] = [PermissionEnum.OWNER_PROMOTION_VIEW_OWN]
): Actor => ({ id, roles: ['HOST'], permissions, emailVerified: true }) as unknown as Actor;

const listing = (id: string, ownerId: string, name: string) => ({
    id,
    ownerId,
    name,
    slug: name.toLowerCase().replace(/\s+/g, '-'),
    publicationStatus: PublicationStatusEnum.PUBLISHED
});

const ACCOMMODATIONS = [
    listing(ACC_ID, OWNER_ID, 'Cabañas del Río'),
    listing(ACC2_ID, OWNER_ID, 'Casa del Sol'),
    listing(FOREIGN_ACC_ID, OTHER_ID, 'Hotel Ajeno')
];
const VENUES = [listing(VEN_ID, OWNER_ID, 'La Parrilla')];
const EXPERIENCES = [listing(EXP_ID, OWNER_ID, 'Paseo en kayak')];

/** Points the listing services at the shared dataset. */
function arrangeListings() {
    const ret = (value: unknown) => value as never;
    vi.spyOn(AccommodationService.prototype, 'list').mockImplementation(
        ret(async (_actor: unknown, params: { where?: { ownerId?: string } }) => {
            const items = ACCOMMODATIONS.filter((r) => r.ownerId === params.where?.ownerId);
            return { data: { items, total: items.length } };
        })
    );
    vi.spyOn(VenueService.prototype, 'listOwn').mockImplementation(
        ret(async (actor: Actor) => ({
            data: { listings: VENUES.filter((r) => r.ownerId === actor.id) }
        }))
    );
    vi.spyOn(ExperienceService.prototype, 'listOwn').mockImplementation(
        ret(async (actor: Actor) => ({
            data: { listings: EXPERIENCES.filter((r) => r.ownerId === actor.id) }
        }))
    );
    const byId = (rows: readonly { id: string }[]) =>
        ret(async (_actor: unknown, id: string) => {
            const found = rows.find((r) => r.id === id);
            return found ? { data: found } : { error: { code: 'NOT_FOUND', message: 'missing' } };
        });
    vi.spyOn(AccommodationService.prototype, 'getById').mockImplementation(byId(ACCOMMODATIONS));
    vi.spyOn(VenueService.prototype, 'getById').mockImplementation(byId(VENUES));
    vi.spyOn(ExperienceService.prototype, 'getById').mockImplementation(byId(EXPERIENCES));
}

interface Row {
    id: string;
    ownerId: string;
    entityType: string;
    entityId: string | null;
    accommodationId: string | null;
    title: string;
    description: string | null;
    discountType: OwnerPromotionDiscountTypeEnum;
    discountValue: number;
    minNights: number | null;
    validFrom: Date;
    validUntil: Date | null;
    windowWeekdays: number[] | null;
    windowStart: string | null;
    windowEnd: string | null;
    maxRedemptions: number | null;
    currentRedemptions: number;
    lifecycleState: LifecycleStatusEnum;
    touristAudience: TouristAudienceEnum;
    vipPausedAt: Date | null;
    deletedAt: Date | null;
}

let seq = 0;
const promo = (overrides: Partial<Row> = {}): Row => {
    seq += 1;
    return {
        id: `e0000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
        ownerId: OWNER_ID,
        entityType: OwnerPromotionEntityTypeEnum.ACCOMMODATION,
        entityId: ACC_ID,
        accommodationId: ACC_ID,
        title: 'Promo',
        description: 'Descripción',
        discountType: OwnerPromotionDiscountTypeEnum.PERCENTAGE,
        discountValue: 20,
        minNights: null,
        validFrom: new Date(NOW.getTime() - DAY),
        validUntil: null,
        windowWeekdays: null,
        windowStart: null,
        windowEnd: null,
        maxRedemptions: null,
        currentRedemptions: 0,
        lifecycleState: LifecycleStatusEnum.ACTIVE,
        touristAudience: TouristAudienceEnum.PLUS,
        vipPausedAt: null,
        deletedAt: null,
        ...overrides
    };
};

const venuePromo = (overrides: Partial<Row> = {}): Row =>
    promo({
        entityType: OwnerPromotionEntityTypeEnum.VENUE,
        entityId: VEN_ID,
        accommodationId: null,
        discountType: OwnerPromotionDiscountTypeEnum.SPECIAL_OFFER,
        discountValue: 0,
        description: '2x1 en tragos',
        ...overrides
    });

const experiencePromo = (overrides: Partial<Row> = {}): Row =>
    promo({
        entityType: OwnerPromotionEntityTypeEnum.EXPERIENCE,
        entityId: EXP_ID,
        accommodationId: null,
        title: 'Kayak 2x1',
        ...overrides
    });

const ownerWidePromo = (overrides: Partial<Row> = {}): Row =>
    promo({ entityId: null, accommodationId: null, title: 'Todas', ...overrides });

/** Makes the promotion service answer `rows`, honoring the owner scope like the real one. */
function arrangePromotions(rows: readonly Row[]) {
    return vi.spyOn(promotionToolService, 'list').mockImplementation((async (
        _actor: unknown,
        options: { where?: { ownerId?: string } }
    ) => {
        const items = rows.filter((r) => r.ownerId === options.where?.ownerId);
        return { data: { items, total: items.length } };
    }) as never);
}

const run = (input: Record<string, unknown>, actor: Actor = actorFor(OWNER_ID)) =>
    runTool({ definition: listPromotionsTool, actor, input, context });

/** The successful data of a run. */
async function data(input: Record<string, unknown>, actor?: Actor) {
    const outcome = await run(input, actor);
    if (!outcome.ok) {
        throw new Error(`expected success, got ${JSON.stringify(outcome)}`);
    }
    return outcome.data as unknown as {
        items: Array<Record<string, any>>;
        total: number;
        page: number;
        pageSize: number;
        hasMore: boolean;
        countsByStatus: Record<string, number>;
        incomplete?: true;
        action: { url: string; label: string };
    };
}

describe('list_promotions', () => {
    beforeAll(() => {
        validateApiEnv();
        injectClock({ clock: { now: () => NOW } });
    });

    beforeEach(() => {
        arrangeListings();
        arrangePromotions([]);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('is a read-only READ_OWN tool visible to whoever may view their own promotions (AC-14)', () => {
        expect(listPromotionsTool.name).toBe('list_promotions');
        expect(listPromotionsTool.isWrite).toBe(false);
        expect(listPromotionsTool.emailUnverifiedOperation).toBe('READ_OWN');
        expect(listPromotionsTool.requiredPermissions).toEqual([
            PermissionEnum.OWNER_PROMOTION_VIEW_OWN
        ]);
        expect(MCP_TOOL_DEFINITIONS.map((tool) => tool.name)).toContain('list_promotions');
    });

    it('publishes one flat object schema', () => {
        const schema = buildToolInputJsonSchema({ definition: listPromotionsTool });
        expect(schema.type).toBe('object');
        expect(schema).not.toHaveProperty('oneOf');
        expect(schema).not.toHaveProperty('anyOf');
    });

    it('warns in its description that active is not visible to every tourist (R-1)', () => {
        const text = listPromotionsTool.description;
        expect(text).toContain('does NOT mean every tourist sees it');
        expect(text).toContain('audience: vip');
        expect(text).toContain('pausedByPlan');
        expect(text).toContain('window');
        expect(text).toContain('cannot create, edit, pause or delete');
    });

    describe('input', () => {
        const parse = (input: Record<string, unknown>) =>
            ListPromotionsInputSchema.safeParse(input);

        it('defaults status, page and page size', () => {
            expect(parse({})).toMatchObject({
                success: true,
                data: { status: 'active', page: 1, pageSize: LIST_PROMOTIONS_DEFAULT_PAGE_SIZE }
            });
        });

        it.each([
            ['a listingId without a vertical', { listingId: ACC_ID }],
            ['a pageSize above 20', { pageSize: 21 }],
            ['an unknown status', { status: 'expired' }],
            ['an unknown key', { ownerId: OTHER_ID }]
        ])('rejects %s', (_label, input) => {
            expect(parse(input).success).toBe(false);
        });
    });

    describe('reading', () => {
        it('returns an active accommodation promotion with its listing name (AC-1)', async () => {
            arrangePromotions([promo({ title: '20% en julio' })]);

            const result = await data({});

            expect(result.items).toHaveLength(1);
            expect(result.items[0]).toMatchObject({
                vertical: VerticalEnum.ACCOMMODATION,
                title: '20% en julio',
                status: 'active',
                audience: 'all',
                pausedByPlan: false,
                benefit: { type: 'percentage', value: 20 },
                appliesTo: { kind: 'listing', id: ACC_ID, name: 'Cabañas del Río' }
            });
        });

        it('reports an owner-wide promotion as all_listings of its vertical and includes it for a listing of that vertical (AC-2)', async () => {
            arrangePromotions([
                ownerWidePromo(),
                promo({ entityId: ACC2_ID, accommodationId: ACC2_ID, title: 'Otra ficha' })
            ]);

            const all = await data({});
            const forListing = await data({ vertical: 'accommodation', listingId: ACC_ID });
            const forOtherVertical = await data({ vertical: 'venue', listingId: VEN_ID });

            expect(all.items.find((i) => i.title === 'Todas')?.appliesTo).toEqual({
                kind: 'all_listings',
                vertical: VerticalEnum.ACCOMMODATION
            });
            expect(forListing.items.map((i) => i.title)).toEqual(['Todas']);
            expect(forOtherVertical.items).toEqual([]);
        });

        it('never reports a venue promotion as all_listings, and carries each vertical (AC-3)', async () => {
            arrangePromotions([venuePromo({ title: 'Del local' }), promo({ title: 'Del aloj' })]);

            const result = await data({});

            const byTitle = Object.fromEntries(result.items.map((i) => [i.title, i]));
            expect(byTitle['Del local']).toMatchObject({
                vertical: VerticalEnum.VENUE,
                appliesTo: { kind: 'listing', id: VEN_ID, name: 'La Parrilla' },
                benefit: { type: 'special_offer', text: '2x1 en tragos' }
            });
            expect(byTitle['Del aloj']?.vertical).toBe(VerticalEnum.ACCOMMODATION);
            expect(result.items.filter((i) => i.appliesTo.kind === 'all_listings')).toEqual([]);
        });

        it('drops a venue-like row with no target as invalid', async () => {
            arrangePromotions([venuePromo({ entityId: null, accommodationId: null })]);

            const result = await data({ status: 'all' });

            expect(result.items).toEqual([]);
        });

        it('reads the target from the legacy column only when entityId is null', async () => {
            arrangePromotions([promo({ entityId: null, accommodationId: ACC2_ID })]);

            const result = await data({});

            expect(result.items[0]?.appliesTo).toMatchObject({ kind: 'listing', id: ACC2_ID });
        });

        it('returns the weekly window of a venue promotion (AC-4)', async () => {
            arrangePromotions([
                venuePromo({ windowWeekdays: [1, 2], windowStart: '18:00', windowEnd: '22:00' })
            ]);

            const result = await data({});

            expect(result.items[0]?.window).toEqual({
                weekdays: [1, 2],
                startTime: '18:00',
                endTime: '22:00'
            });
            expect(result.items[0]?.minNights).toBeNull();
        });

        it('lists only active ones by default but counts every state (AC-5)', async () => {
            arrangePromotions([
                promo({ title: 'viva' }),
                promo({ title: 'pausada', lifecycleState: LifecycleStatusEnum.INACTIVE }),
                promo({ title: 'vencida', validUntil: new Date(NOW.getTime() - 1000) })
            ]);

            const result = await data({});

            expect(result.items.map((i) => i.title)).toEqual(['viva']);
            expect(result.countsByStatus).toEqual({
                active: 1,
                scheduled: 0,
                paused: 1,
                draft: 0,
                ended: 1
            });
            expect(result.total).toBe(1);
        });

        it('treats an ACTIVE row with a past validUntil as ended (AC-6)', async () => {
            arrangePromotions([promo({ validUntil: new Date(NOW.getTime() - DAY) })]);

            const ended = await data({ status: 'ended' });
            const active = await data({});

            expect(ended.items[0]?.status).toBe('ended');
            expect(active.items).toEqual([]);
        });

        it('treats an ACTIVE row that starts tomorrow as scheduled (AC-7)', async () => {
            arrangePromotions([promo({ validFrom: new Date(NOW.getTime() + DAY) })]);

            const result = await data({ status: 'scheduled' });

            expect(result.items[0]?.status).toBe('scheduled');
        });

        it('flags a VIP promotion paused by the plan and links the subscription (AC-8)', async () => {
            arrangePromotions([
                promo({
                    lifecycleState: LifecycleStatusEnum.INACTIVE,
                    touristAudience: TouristAudienceEnum.VIP,
                    vipPausedAt: new Date(NOW.getTime() - DAY)
                })
            ]);

            const result = await data({ status: 'paused' });

            expect(result.items[0]).toMatchObject({
                status: 'paused',
                audience: 'vip',
                pausedByPlan: true
            });
            expect(result.action.url).toBe(`${site()}/es/mi-cuenta/suscripcion/`);
        });

        it.each([
            ['archived', { lifecycleState: LifecycleStatusEnum.ARCHIVED }],
            ['ended by date', { validUntil: new Date(NOW.getTime() - DAY) }]
        ])('does not flag %s promotion with a stale VIP stamp as paused by plan', async (_label, overrides) => {
            arrangePromotions([
                promo({
                    touristAudience: TouristAudienceEnum.VIP,
                    vipPausedAt: new Date(NOW.getTime() - 2 * DAY),
                    ...overrides
                })
            ]);

            const result = await data({ status: 'ended' });

            expect(result.items[0]?.status).toBe('ended');
            expect(result.items[0]?.pausedByPlan).toBe(false);
            expect(result.action.url).not.toContain('suscripcion');
        });

        it('omits the listing name when the listing is not in the owner list', async () => {
            arrangePromotions([promo({ entityId: 'a7777777-7777-4777-8777-777777777777' })]);

            const result = await data({});

            expect(result.items[0]?.appliesTo).toEqual({
                kind: 'listing',
                id: 'a7777777-7777-4777-8777-777777777777'
            });
        });

        it('paginates with a correct total and hasMore (AC-9)', async () => {
            arrangePromotions(Array.from({ length: 25 }, (_, i) => promo({ title: `P${i}` })));

            const first = await data({ pageSize: 20 });
            const second = await data({ pageSize: 20, page: 2 });

            expect(first.items).toHaveLength(20);
            expect(first.total).toBe(25);
            expect(first.hasMore).toBe(true);
            expect(second.items).toHaveLength(5);
            expect(second.hasMore).toBe(false);
        });

        it('keeps a page of long descriptions inside the response budget (AC-9)', async () => {
            const long = 'x'.repeat(1000);
            arrangePromotions(
                Array.from({ length: 20 }, () =>
                    promo({ description: long, title: 'T'.repeat(200) })
                )
            );

            const outcome = await run({ pageSize: 20 });

            expect(outcome.ok).toBe(true);
            expect(JSON.stringify(outcome).length).toBeLessThan(MCP_RESULT_MAX_CHARS);
        });

        it('returns money as an integer in cents and free nights without a value', async () => {
            arrangePromotions([
                promo({
                    discountType: OwnerPromotionDiscountTypeEnum.FIXED,
                    discountValue: 500000
                }),
                promo({ discountType: OwnerPromotionDiscountTypeEnum.FREE_NIGHT, minNights: 3 })
            ]);

            const result = await data({});

            expect(result.items.map((i) => i.benefit)).toEqual([
                { type: 'fixed', value: 500000 },
                { type: 'free_night' }
            ]);
            expect(result.items[1]?.minNights).toBe(3);
        });

        it('never shows a deleted promotion (AC-12)', async () => {
            arrangePromotions([promo({ deletedAt: new Date(NOW.getTime() - DAY) })]);

            const result = await data({ status: 'all' });

            expect(result.items).toEqual([]);
            expect(result.countsByStatus.active).toBe(0);
        });

        it('reads one scope, without entityType, for the session owner only (AC-13)', async () => {
            const spy = arrangePromotions([
                promo({ title: 'mine' }),
                promo({ title: 'theirs', ownerId: OTHER_ID })
            ]);

            const result = await data({});

            expect(spy).toHaveBeenCalledTimes(1);
            const options = spy.mock.calls[0]?.[1] as { where: Record<string, unknown> };
            expect(options.where).toEqual({ ownerId: OWNER_ID });
            expect(result.items.map((i) => i.title)).toEqual(['mine']);
        });

        it('marks the result incomplete when more rows exist than were read', async () => {
            vi.spyOn(promotionToolService, 'list').mockResolvedValue({
                data: { items: [promo()], total: 500 }
            } as never);

            const result = await data({});

            expect(result.incomplete).toBe(true);
        });
    });

    describe('links', () => {
        it('points an accommodation result at the account promotions page', async () => {
            arrangePromotions([promo()]);

            const result = await data({});

            expect(result.action.url).toBe(`${site()}/es/mi-cuenta/promociones/`);
        });

        it('points a venue result at the promotions section of that venue', async () => {
            arrangePromotions([venuePromo()]);

            const result = await data({});

            expect(result.action.url).toBe(
                `${site()}/es/mi-cuenta/comercio/venue/${VEN_ID}/editar/promociones/`
            );
        });

        it('points an experience result at the promotions section of that experience (HOS-2705)', async () => {
            arrangePromotions([experiencePromo()]);

            const result = await data({});

            expect(result.items[0]).toMatchObject({
                vertical: VerticalEnum.EXPERIENCE,
                title: 'Kayak 2x1',
                appliesTo: { kind: 'listing', id: EXP_ID, name: 'Paseo en kayak' }
            });
            expect(result.action.url).toBe(
                `${site()}/es/mi-cuenta/comercio/experience/${EXP_ID}/editar/promociones/`
            );
        });

        it('points an empty answer at the promotions page', async () => {
            const result = await data({});

            expect(result.items).toEqual([]);
            expect(result.action.url).toBe(`${site()}/es/mi-cuenta/promociones/`);
        });
    });

    describe('refusals', () => {
        it('names the vertical in the refusal of one without promotions (AC-11)', async () => {
            // Arrange: every listing vertical has promotions since HOS-2705, so take
            // experiences out of the registry for this one call, as a vertical that had none.
            const scopes = OWNER_PROMOTION_SCOPES as Record<string, unknown>;
            const experienceScope = scopes[OwnerPromotionEntityTypeEnum.EXPERIENCE];
            delete scopes[OwnerPromotionEntityTypeEnum.EXPERIENCE];

            try {
                // Act
                const outcome = await run({ vertical: 'experience' });

                // Assert
                expect(outcome.ok).toBe(false);
                expect(JSON.stringify(outcome)).toContain('experience');
                expect(JSON.stringify(outcome)).toContain('no tiene promociones');
            } finally {
                scopes[OwnerPromotionEntityTypeEnum.EXPERIENCE] = experienceScope;
            }
        });

        it('answers a foreign listing like a missing one, without a link carrying the id (AC-10)', async () => {
            const foreign = await run({ vertical: 'accommodation', listingId: FOREIGN_ACC_ID });
            const missing = await run({
                vertical: 'accommodation',
                listingId: 'a9999999-9999-4999-8999-999999999999'
            });

            expect(foreign).toEqual(missing);
            expect(JSON.stringify(foreign)).toContain(TOOL_NOT_FOUND_MESSAGE);
            expect(JSON.stringify(foreign)).not.toContain(FOREIGN_ACC_ID);
        });

        it('refuses a caller without the permission', async () => {
            const outcome = await run({}, actorFor(OWNER_ID, []));

            expect(outcome.ok).toBe(false);
        });
    });

    it('serves every vertical of the scope registry through the listing tools (AC-18)', () => {
        for (const scope of Object.values(OWNER_PROMOTION_SCOPES)) {
            expect(LISTING_TOOL_VERTICALS as readonly string[]).toContain(scope.vertical);
        }
    });

    describe('a vertical added to the registry later (AC-18)', () => {
        const FICTITIOUS = 'fictitious_vertical';

        afterEach(() => {
            delete (OWNER_PROMOTION_SCOPES as Record<string, unknown>)[FICTITIOUS];
        });

        it('lists its rows and links them with no change to the tool', async () => {
            // Arrange: a registry row for experiences and one seeded promotion
            (OWNER_PROMOTION_SCOPES as Record<string, unknown>)[FICTITIOUS] = {
                vertical: VerticalEnum.EXPERIENCE,
                ownerWide: false,
                manage: { kind: 'editor_section', sectionId: 'promotions' }
            };
            arrangePromotions([
                promo({
                    entityType: FICTITIOUS,
                    entityId: EXP_ID,
                    accommodationId: null,
                    title: 'Kayak 2x1'
                })
            ]);

            // Act
            const result = await data({ vertical: 'experience' });

            // Assert
            expect(result.items[0]).toMatchObject({
                vertical: VerticalEnum.EXPERIENCE,
                title: 'Kayak 2x1',
                appliesTo: { kind: 'listing', id: EXP_ID, name: 'Paseo en kayak' }
            });
            expect(result.action.url).toContain(`/experience/${EXP_ID}/`);
        });
    });
});
