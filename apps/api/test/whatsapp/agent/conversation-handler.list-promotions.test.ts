import type { StubAgentStep } from '@repo/ai-core';
import { LifecycleStatusEnum, PublicationStatusEnum } from '@repo/schemas';
import { AccommodationService, ExperienceService, VenueService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { listPromotionsTool } from '../../../src/mcp/tools/promotion/list-promotions';
import { promotionToolService } from '../../../src/mcp/tools/promotion/promotion-reader';
import { injectClock } from '../../../src/utils/clock';
import { env, validateApiEnv } from '../../../src/utils/env';
import { handleLinkedMessage } from '../../../src/whatsapp/agent/conversation-handler';
import { buildAgentTools } from '../../../src/whatsapp/agent/tool-adapter';
import { inbound, LINK, makeHarness, USER_ID } from './conversation-handler.fixtures';

/**
 * HOS-2925 (AC-15): the conversation handler runs the REAL `list_promotions`
 * tool through the real agent loop, driven by the scripted stub provider. It is
 * a read: it runs with no confirmation and no buttons, and the final answer
 * carries the same link the tool returned.
 */

const ACCOMMODATION_ID = 'a1111111-1111-4111-8111-111111111111';
const site = () => env.HOSPEDA_SITE_URL.replace(/\/+$/, '');

const accommodation = {
    id: ACCOMMODATION_ID,
    ownerId: USER_ID,
    name: 'Cabañas del Río',
    slug: 'cabanas-del-rio',
    publicationStatus: PublicationStatusEnum.PUBLISHED
};

const promotionRow = {
    id: 'e0000000-0000-4000-8000-000000000001',
    ownerId: USER_ID,
    entityType: 'accommodation',
    entityId: ACCOMMODATION_ID,
    accommodationId: ACCOMMODATION_ID,
    title: '20% en temporada baja',
    description: null,
    discountType: 'percentage',
    discountValue: 20,
    minNights: null,
    validFrom: new Date('2026-12-01T00:00:00.000Z'),
    validUntil: null,
    windowWeekdays: null,
    windowStart: null,
    windowEnd: null,
    maxRedemptions: null,
    currentRedemptions: 0,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    touristAudience: 'plus',
    vipPausedAt: null,
    deletedAt: null
};

/** A harness whose agent tools are the real `list_promotions`, with outputs captured. */
function promotionsHarness(script: readonly StubAgentStep[]) {
    const h = makeHarness({ script });
    const outputs: unknown[] = [];
    const deps = {
        ...h.deps,
        buildTools: (input: Parameters<typeof h.deps.buildTools>[0]) =>
            buildAgentTools({ ...input, definitions: [listPromotionsTool] }).map((tool) => ({
                ...tool,
                async execute(args: Parameters<typeof tool.execute>[0]) {
                    const result = await tool.execute(args);
                    outputs.push(result.output);
                    return result;
                }
            }))
    };
    return { h, deps, outputs };
}

describe('handleLinkedMessage: the owner asks for their promotions', () => {
    beforeAll(() => {
        validateApiEnv();
        injectClock({ clock: { now: () => new Date('2026-12-09T12:00:00.000Z') } });
    });

    beforeEach(() => {
        vi.spyOn(AccommodationService.prototype, 'list').mockResolvedValue({
            data: { items: [accommodation], total: 1 }
        } as never);
        vi.spyOn(VenueService.prototype, 'listOwn').mockResolvedValue({
            data: { listings: [] }
        } as never);
        vi.spyOn(ExperienceService.prototype, 'listOwn').mockResolvedValue({
            data: { listings: [] }
        } as never);
        vi.spyOn(promotionToolService, 'list').mockResolvedValue({
            data: { items: [promotionRow], total: 1 }
        } as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('should run the read with no confirmation and answer with the panel link (AC-15)', async () => {
        // Arrange
        const url = `${site()}/es/mi-cuenta/promociones/`;
        const { h, deps, outputs } = promotionsHarness([
            { toolCalls: [{ name: 'list_promotions', input: {} }] },
            { text: `Tenés 1 promoción activa: 20% en temporada baja. Administrala acá: ${url}` }
        ]);

        // Act
        await handleLinkedMessage({
            link: LINK,
            inbound: inbound({ body: '¿tengo promociones activas?' }),
            deps
        });

        // Assert
        expect(outputs).toEqual([
            expect.objectContaining({
                items: [
                    expect.objectContaining({ title: '20% en temporada baja', status: 'active' })
                ],
                action: expect.objectContaining({ url })
            })
        ]);
        expect(h.sent.at(-1)?.text).toContain(url);
        expect(h.sent.every((message) => !('buttons' in message) || !message.buttons)).toBe(true);
    });
});
