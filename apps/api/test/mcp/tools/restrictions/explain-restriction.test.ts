/**
 * HOS-2922 (AC-6 to AC-10) - `explain_restriction`: the approved reason and an
 * exact panel link, built by the tool, never confirming an id that is not the
 * caller's.
 *
 * @module test/mcp/tools/restrictions/explain-restriction
 */

import { PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import {
    AccommodationService,
    type Actor,
    ExperienceService,
    VenueService
} from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MCP_TOOL_DEFINITIONS } from '../../../../src/mcp/tools/registry';
import {
    EXPLAIN_RESTRICTION_VERTICAL_NOTE,
    type ExplainRestrictionResult,
    explainRestrictionTool
} from '../../../../src/mcp/tools/restrictions/explain-restriction';
import { RESTRICTION_CATALOG } from '../../../../src/mcp/tools/restrictions/restriction-catalog';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import { injectClock } from '../../../../src/utils/clock';
import { env, validateApiEnv } from '../../../../src/utils/env';
import { buildWhatsAppToolContext } from '../../../../src/whatsapp/agent/channel-context';
import { buildAgentTools } from '../../../../src/whatsapp/agent/tool-adapter';

const subscriptionBlock = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/mcp/tools/plan/my-plan-block', () => ({
    readSubscriptionBlock: subscriptionBlock
}));

const OWNER_ID = '1f2e3d4c-5b6a-4789-8abc-def012345678';
const OTHER_ID = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const ACC_ID = 'a1111111-1111-4111-8111-111111111111';
const VEN_ID = 'b1111111-1111-4111-8111-111111111111';
const FOREIGN_VEN_ID = 'b2222222-2222-4222-8222-222222222222';
const context = { channel: 'whatsapp' } as const;

const actorFor = (permissions: readonly PermissionEnum[] = []): Actor =>
    ({ id: OWNER_ID, roles: ['HOST'], permissions, emailVerified: true }) as unknown as Actor;

const row = (
    id: string,
    ownerId: string,
    name: string,
    publicationStatus: PublicationStatusEnum = PublicationStatusEnum.PUBLISHED
) => ({
    id,
    ownerId,
    name,
    slug: name.toLowerCase().replace(/\s+/g, '-'),
    publicationStatus
});

interface Dataset {
    readonly accommodations: readonly ReturnType<typeof row>[];
    readonly venues: readonly ReturnType<typeof row>[];
}

/** Points the owner-listing reads at a dataset. */
function arrangeServices({ accommodations, venues }: Dataset) {
    vi.spyOn(AccommodationService.prototype, 'list').mockImplementation((async (
        _actor: unknown,
        params: { where?: { ownerId?: string } }
    ) => {
        const items = accommodations.filter((r) => r.ownerId === params.where?.ownerId);
        return { data: { items, total: items.length } };
    }) as never);
    vi.spyOn(VenueService.prototype, 'listOwn').mockImplementation((async (actor: Actor) => ({
        data: { listings: venues.filter((r) => r.ownerId === actor.id) }
    })) as never);
    vi.spyOn(ExperienceService.prototype, 'listOwn').mockImplementation((async () => ({
        data: { listings: [] }
    })) as never);
}

const site = () => env.HOSPEDA_SITE_URL.replace(/\/+$/, '');

async function explain(
    input: Record<string, unknown>,
    actor: Actor = actorFor()
): Promise<ExplainRestrictionResult> {
    const outcome = await runTool({ definition: explainRestrictionTool, actor, input, context });
    if (!outcome.ok) {
        throw new Error(`explain_restriction failed: ${JSON.stringify(outcome)}`);
    }
    return outcome.data as ExplainRestrictionResult;
}

describe('explain_restriction', () => {
    beforeAll(() => {
        validateApiEnv();
        injectClock({ clock: { now: () => new Date('2026-12-07T12:00:00Z') } });
    });

    beforeEach(() => {
        subscriptionBlock.mockReset();
        arrangeServices({
            accommodations: [row(ACC_ID, OWNER_ID, 'Cabañas del Río')],
            venues: [row(VEN_ID, OWNER_ID, 'La Parrilla'), row(FOREIGN_VEN_ID, OTHER_ID, 'Ajeno')]
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('should be a registered read-only READ_OWN tool', () => {
        expect(explainRestrictionTool.isWrite).toBe(false);
        expect(explainRestrictionTool.emailUnverifiedOperation).toBe('READ_OWN');
        expect(MCP_TOOL_DEFINITIONS.map((tool) => tool.name)).toContain('explain_restriction');
    });

    it('should describe every catalog id in the tool description', () => {
        for (const id of Object.keys(RESTRICTION_CATALOG)) {
            expect(explainRestrictionTool.description).toContain(id);
        }
    });

    it('should answer the reason and the exact editor link of an owned listing (AC-6)', async () => {
        const result = await explain({
            restrictionId: 'rename_listing',
            vertical: 'venue',
            listingId: VEN_ID
        });

        expect(result).toMatchObject({
            kind: 'always_off_chat',
            decidedByHospeda: true,
            reason: RESTRICTION_CATALOG.rename_listing.reason,
            action: {
                url: `${site()}/es/mi-cuenta/comercio/venue/${VEN_ID}/editar/datos/`,
                label: 'Abrir el editor de la publicación'
            }
        });
    });

    it('should return the unpublish offer as its own field for delete_listing (HOS-2992)', async () => {
        const result = await explain({ restrictionId: 'delete_listing' });

        expect(result.offer).toEqual({
            tool: 'set_listing_publication',
            text: expect.stringContaining('despublique')
        });
        // The approved reason is untouched.
        expect(result.reason).toBe(RESTRICTION_CATALOG.delete_listing.reason);
    });

    it('should omit the offer when the owner has no listing that can be unpublished (HOS-2992)', async () => {
        arrangeServices({
            accommodations: [row(ACC_ID, OWNER_ID, 'Borrador', PublicationStatusEnum.DRAFT)],
            venues: []
        });

        const result = await explain({ restrictionId: 'delete_listing' });

        expect(result).not.toHaveProperty('offer');
        expect(result.reason).toBe(RESTRICTION_CATALOG.delete_listing.reason);
    });

    it('should omit the offer when the named own listing is not published (HOS-2992)', async () => {
        arrangeServices({
            accommodations: [
                row(ACC_ID, OWNER_ID, 'Borrador', PublicationStatusEnum.DRAFT),
                row('a4444444-4444-4444-8444-444444444444', OWNER_ID, 'Publicada')
            ],
            venues: []
        });

        const result = await explain({
            restrictionId: 'delete_listing',
            vertical: 'accommodation',
            listingId: ACC_ID
        });

        expect(result).not.toHaveProperty('offer');
    });

    it('should answer a foreign and a non-existent listing id exactly like no id at all (HOS-2992)', async () => {
        const none = await explain({ restrictionId: 'delete_listing', vertical: 'venue' });
        const foreign = await explain({
            restrictionId: 'delete_listing',
            vertical: 'venue',
            listingId: FOREIGN_VEN_ID
        });
        const missing = await explain({
            restrictionId: 'delete_listing',
            vertical: 'venue',
            listingId: 'c9999999-9999-4999-8999-999999999999'
        });

        expect(foreign).toEqual(none);
        expect(missing).toEqual(none);
        expect(none.offer?.tool).toBe('set_listing_publication');
    });

    it('should omit the offer for a restriction with no alternative (HOS-2992)', async () => {
        const result = await explain({ restrictionId: 'rename_listing' });

        expect(result).not.toHaveProperty('offer');
    });

    it('should tell the model to relay the offer instead of repeating the reason (HOS-2992)', () => {
        expect(explainRestrictionTool.description).toContain('"offer"');
        expect(explainRestrictionTool.description).toContain('relay "offer.text"');
        expect(explainRestrictionTool.description).toContain('do not repeat the last sentence');
    });

    it('should link the list, never the id, for a foreign listing (AC-7)', async () => {
        const result = await explain({
            restrictionId: 'rename_listing',
            vertical: 'venue',
            listingId: FOREIGN_VEN_ID
        });

        expect(result.action?.url).toBe(`${site()}/es/mi-cuenta/comercio/`);
        expect(JSON.stringify(result)).not.toContain(FOREIGN_VEN_ID);
    });

    it('should link the list for a listing that does not exist (AC-7)', async () => {
        const missing = 'c9999999-9999-4999-8999-999999999999';
        const result = await explain({
            restrictionId: 'rename_listing',
            vertical: 'venue',
            listingId: missing
        });

        expect(result.action?.url).toBe(`${site()}/es/mi-cuenta/comercio/`);
        expect(JSON.stringify(result)).not.toContain(missing);
    });

    it('should link the plans of the vertical when there is no subscription (AC-8)', async () => {
        subscriptionBlock.mockResolvedValue({ subscription: {} });

        const result = await explain(
            { restrictionId: 'payments_and_plan', vertical: 'venue' },
            actorFor([PermissionEnum.BILLING_VIEW_OWN])
        );

        expect(result.action?.url).toBe(`${site()}/es/planes/comer-y-salir/`);
    });

    it('should link the subscription when there is one (AC-8)', async () => {
        subscriptionBlock.mockResolvedValue({ subscription: { venue: { vertical: 'venue' } } });

        const result = await explain(
            { restrictionId: 'payments_and_plan', vertical: 'venue' },
            actorFor([PermissionEnum.BILLING_VIEW_OWN])
        );

        expect(result.action?.url).toBe(`${site()}/es/mi-cuenta/suscripcion/`);
    });

    it('should link the subscription when the plan cannot be read', async () => {
        subscriptionBlock.mockResolvedValue({ unavailable: true });

        const result = await explain(
            { restrictionId: 'payments_and_plan', vertical: 'venue' },
            actorFor([PermissionEnum.BILLING_VIEW_OWN])
        );

        expect(result.action?.url).toBe(`${site()}/es/mi-cuenta/suscripcion/`);
        expect(subscriptionBlock).toHaveBeenCalledTimes(1);
    });

    it('should not read the plan for a restriction that does not need it', async () => {
        await explain({ restrictionId: 'rename_listing', vertical: 'venue' });

        expect(subscriptionBlock).not.toHaveBeenCalled();
    });

    it('should not read the owner listings for an account-level page', async () => {
        const list = vi.spyOn(VenueService.prototype, 'listOwn');

        const result = await explain({ restrictionId: 'account_security' });

        expect(result.action?.url).toBe(`${site()}/es/mi-cuenta/cambiar-contrasena/`);
        expect(list).not.toHaveBeenCalled();
    });

    it('should infer the vertical from the only vertical the owner has', async () => {
        arrangeServices({ accommodations: [], venues: [row(VEN_ID, OWNER_ID, 'La Parrilla')] });

        const result = await explain({ restrictionId: 'delete_listing' });

        expect(result.action?.url).toBe(`${site()}/es/mi-cuenta/comercio/`);
    });

    it('should ask for the vertical when the owner has several and sent none', async () => {
        const result = await explain({ restrictionId: 'delete_listing' });

        expect(result.action).toBeUndefined();
        expect(result.note).toBe(EXPLAIN_RESTRICTION_VERTICAL_NOTE);
        expect(result.reason).toBe(RESTRICTION_CATALOG.delete_listing.reason);
    });

    it('should hand the WhatsApp model the section link through the agent adapter (AC-12)', async () => {
        const [tool] = buildAgentTools({
            actor: actorFor(),
            context: buildWhatsAppToolContext({ locale: 'es' }),
            definitions: [explainRestrictionTool],
            reply: { toE164: '+5493442123456', inboundId: 'in-1' }
        });

        const { output } = await tool!.execute({
            input: { restrictionId: 'rename_listing', vertical: 'venue', listingId: VEN_ID }
        });

        expect(output).toMatchObject({
            decidedByHospeda: true,
            action: { url: `${site()}/es/mi-cuenta/comercio/venue/${VEN_ID}/editar/datos/` }
        });
    });

    it('should reject an id outside the catalog as data, without throwing (AC-10)', async () => {
        const outcome = await runTool({
            definition: explainRestrictionTool,
            actor: actorFor(),
            input: { restrictionId: 'launch_rocket' },
            context
        });

        expect(outcome.ok).toBe(false);
        if (!outcome.ok) {
            expect(outcome.failure.code).toBe('VALIDATION_ERROR');
        }
    });
});
