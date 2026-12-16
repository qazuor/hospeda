/**
 * The WhatsApp agent path of `list_promotions` lists the promotions of every
 * vertical when the model invents filters: an accommodation promotion and a
 * venue one are both returned (staging answered 2 of 3 because the model
 * invented a `vertical`).
 *
 * @module test/mcp/tools/promotion/list-promotions.agent-all-verticals
 */

import {
    LifecycleStatusEnum,
    OwnerPromotionDiscountTypeEnum,
    OwnerPromotionEntityTypeEnum,
    PermissionEnum,
    PublicationStatusEnum,
    TouristAudienceEnum
} from '@repo/schemas';
import {
    AccommodationService,
    type Actor,
    ExperienceService,
    VenueService
} from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { listPromotionsTool } from '../../../../src/mcp/tools/promotion/list-promotions';
import { LIST_PROMOTIONS_DESCRIPTIONS } from '../../../../src/mcp/tools/promotion/list-promotions-description';
import { promotionToolService } from '../../../../src/mcp/tools/promotion/promotion-reader';
import { MCP_RESULT_MAX_CHARS } from '../../../../src/mcp/tools/response-budget';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import { injectClock } from '../../../../src/utils/clock';
import { validateApiEnv } from '../../../../src/utils/env';
import { buildWhatsAppToolContext } from '../../../../src/whatsapp/agent/channel-context';
import { buildAgentTools } from '../../../../src/whatsapp/agent/tool-adapter';

const OWNER_ID = '1f2e3d4c-5b6a-4789-8abc-def012345678';
const OTHER_ID = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const ACC_ID = 'a1111111-1111-4111-8111-111111111111';
const ACC2_ID = 'a3333333-3333-4333-8333-333333333333';
const VEN_ID = 'b1111111-1111-4111-8111-111111111111';
const EXP_ID = 'c1111111-1111-4111-8111-111111111111';
const FOREIGN_ACC_ID = 'a2222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-09T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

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

const context = buildWhatsAppToolContext({ locale: 'es' });

describe('list_promotions through the WhatsApp agent schema', () => {
    beforeAll(() => {
        validateApiEnv();
        injectClock({ clock: { now: () => NOW } });
    });

    beforeEach(() => {
        arrangeListings();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each([
        ['no arguments', {}],
        [
            'an invented vertical and an all-f listing id',
            {
                vertical: 'accommodation',
                listingId: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
                status: 'active',
                pageSize: 1
            }
        ]
    ])('should return the accommodation, venue and owner-wide promotions with %s', async (_label, raw) => {
        // Arrange
        arrangePromotions([
            promo({ title: 'Promo alojamiento' }),
            venuePromo({ title: 'Promo gastronomia' }),
            ownerWidePromo({ title: 'Promo todas' })
        ]);
        const actor = actorFor(OWNER_ID);
        const [tool] = buildAgentTools({
            actor,
            context,
            definitions: [listPromotionsTool],
            reply: { toE164: '+5493442123456', inboundId: 'in-1' },
            send: vi.fn()
        });
        const parsed = tool!.inputSchema.safeParse(raw);
        expect(parsed.success).toBe(true);

        // Act
        const outcome = await runTool({
            definition: listPromotionsTool,
            actor,
            input: parsed.data as Record<string, unknown>,
            context: { channel: 'mcp' }
        });

        // Assert
        expect(outcome.ok).toBe(true);
        const data = (
            outcome as unknown as { data: { items: Array<{ title: string }>; total: number } }
        ).data;
        expect(data.items.map((item) => item.title).sort()).toEqual([
            'Promo alojamiento',
            'Promo gastronomia',
            'Promo todas'
        ]);
        expect(data.total).toBe(3);
    });

    describe('ownListings (HOS-2993: a foreign or unknown id is never claimed as theirs)', () => {
        type OwnRef = { id: string; vertical: string; name: string };
        interface Data {
            items: Array<{ title: string }>;
            ownListings?: OwnRef[];
            ownListingsPartial?: true;
            incomplete?: true;
        }
        const call = async (): Promise<{ data: Data; chars: number }> => {
            const actor = actorFor(OWNER_ID);
            const outcome = await runTool({
                definition: listPromotionsTool,
                actor,
                input: { status: 'all', pageSize: 20 },
                context: { channel: 'mcp' }
            });
            const data = (outcome as unknown as { data: Data }).data;
            return { data, chars: JSON.stringify(data).length };
        };
        const manyListings = (count: number, nameLength: number) =>
            Array.from({ length: count }, (_, i) => ({
                ...listing(
                    `a9${String(i).padStart(6, '0')}-9999-4999-8999-999999999999`,
                    OWNER_ID,
                    `${'N'.repeat(nameLength)}${i}`
                )
            }));

        it('should list exactly the owner own listings of the verticals with promotions, complete', async () => {
            arrangePromotions([ownerWidePromo({ title: 'Todas' })]);

            const { data } = await call();

            expect([...(data.ownListings ?? [])].sort((x, y) => x.id.localeCompare(y.id))).toEqual([
                { id: ACC_ID, vertical: 'accommodation', name: 'Cabañas del Río' },
                { id: ACC2_ID, vertical: 'accommodation', name: 'Casa del Sol' },
                { id: VEN_ID, vertical: 'venue', name: 'La Parrilla' },
                { id: EXP_ID, vertical: 'experience', name: 'Paseo en kayak' }
            ]);
            expect(data.ownListingsPartial).toBeUndefined();
        });

        it('should mark the list partial and cap it when the owner has more than the tool reads', async () => {
            // Arrange: 120 accommodations, only the first 100 are read (as the real service does)
            const rows = manyListings(120, 10);
            vi.spyOn(AccommodationService.prototype, 'list').mockImplementation((async () => ({
                data: { items: rows.slice(0, 100), total: 120 }
            })) as never);
            arrangePromotions([ownerWidePromo({ title: 'Todas' })]);

            // Act
            const { data } = await call();

            // Assert
            expect(data.ownListings).toHaveLength(40);
            expect(data.ownListingsPartial).toBe(true);
            expect(data.incomplete).toBe(true);
        });

        it('should keep a result with 100 long-named listings and a full page inside the response budget', async () => {
            const rows = manyListings(100, 200);
            vi.spyOn(AccommodationService.prototype, 'list').mockImplementation((async () => ({
                data: { items: rows, total: 100 }
            })) as never);
            arrangePromotions(
                Array.from({ length: 20 }, (_, i) =>
                    promo({ title: `P${i}`, description: 'D'.repeat(2000) })
                )
            );

            const { data, chars } = await call();

            expect(chars).toBeLessThanOrEqual(MCP_RESULT_MAX_CHARS);
            // 100 listings were read but the list was trimmed: it must say so
            expect(data.ownListingsPartial).toBe(true);
            expect(data.ownListings?.every((l) => l.name.length <= 40)).toBe(true);
        });

        it('should still answer, without ownListings and marked partial, when the listings cannot be read', async () => {
            vi.spyOn(AccommodationService.prototype, 'list').mockImplementation((async () => ({
                error: { code: 'INTERNAL_ERROR', message: 'down' }
            })) as never);
            arrangePromotions([promo({ title: 'Promo propia' })]);

            const { data } = await call();

            expect(data.items.map((item) => item.title)).toEqual(['Promo propia']);
            expect(data).not.toHaveProperty('ownListings');
            expect(data.ownListingsPartial).toBe(true);
        });

        it('should tell the agent what to say for a missing listing and for a partial list', () => {
            const text = LIST_PROMOTIONS_DESCRIPTIONS.agent;

            expect(text).toContain('did not find that listing among theirs');
            expect(text).toContain('answer the same way for an id that belongs to someone else');
            expect(text).toContain('"ownListingsPartial" is true');
            expect(text).toContain('never say a listing is not theirs');
        });
    });

    it('should link the account promotions page when the items span several verticals (regression)', async () => {
        // Arrange: 2 accommodation promos and a venue one, as in the HOS-2925 P-08 smoke
        arrangePromotions([
            venuePromo({ title: 'V1' }),
            promo({ title: 'A1' }),
            promo({ title: 'A2', entityId: ACC2_ID, accommodationId: ACC2_ID })
        ]);
        const actor = actorFor(OWNER_ID);

        // Act
        const outcome = await runTool({
            definition: listPromotionsTool,
            actor,
            input: { status: 'all', pageSize: 20 },
            context: { channel: 'mcp' }
        });

        // Assert
        const data = (outcome as unknown as { data: { action: { url: string } } }).data;
        expect(data.action.url).toContain('/mi-cuenta/promociones');
        expect(data.action.url).not.toContain(VEN_ID);
    });

    it('should keep the listing editor link when every item belongs to one listing', async () => {
        // Arrange
        arrangePromotions([venuePromo({ title: 'V1' }), venuePromo({ title: 'V1b' })]);

        // Act
        const outcome = await runTool({
            definition: listPromotionsTool,
            actor: actorFor(OWNER_ID),
            input: { status: 'all', pageSize: 20 },
            context: { channel: 'mcp' }
        });

        // Assert
        const data = (outcome as unknown as { data: { action: { url: string } } }).data;
        expect(data.action.url).toContain(VEN_ID);
    });

    it('should list paused and expired promotions through the agent schema (regression)', async () => {
        // Arrange
        arrangePromotions([
            promo({ title: 'Activa' }),
            promo({ title: 'Pausada', lifecycleState: LifecycleStatusEnum.INACTIVE }),
            promo({ title: 'Vencida', validUntil: new Date(NOW.getTime() - DAY / 2) })
        ]);
        const actor = actorFor(OWNER_ID);
        const [tool] = buildAgentTools({
            actor,
            context,
            definitions: [listPromotionsTool],
            reply: { toE164: '+5493442123456', inboundId: 'in-1' },
            send: vi.fn()
        });
        const parsed = tool!.inputSchema.safeParse({});

        // Act
        const outcome = await runTool({
            definition: listPromotionsTool,
            actor,
            input: parsed.data as Record<string, unknown>,
            context: { channel: 'mcp' }
        });

        // Assert
        const items = (outcome as unknown as { data: { items: Array<{ status: string }> } }).data
            .items;
        expect(items.map((i) => i.status).sort()).toEqual(['active', 'ended', 'paused']);
    });
});
