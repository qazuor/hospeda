import type { StubAgentStep } from '@repo/ai-core';
import { PublicationStatusEnum } from '@repo/schemas';
import { AccommodationService, ExperienceService, VenueService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { explainRestrictionTool } from '../../../src/mcp/tools/restrictions/explain-restriction';
import { env, validateApiEnv } from '../../../src/utils/env';
import { handleLinkedMessage } from '../../../src/whatsapp/agent/conversation-handler';
import { buildAgentTools } from '../../../src/whatsapp/agent/tool-adapter';
import { inbound, LINK, makeHarness, USER_ID } from './conversation-handler.fixtures';

/**
 * HOS-2922 (AC-12, AC-17): the conversation handler runs the REAL
 * `explain_restriction` tool through the real agent loop, driven by the scripted
 * stub provider. The stub model can only replay its script, so the link in its
 * final text is checked against what the tool actually returned: the tool output
 * is captured and the two must carry the same URL.
 */

const VENUE_ID = 'b1111111-1111-4111-8111-111111111111';
const ACCOMMODATION_ID = 'a1111111-1111-4111-8111-111111111111';

const row = (id: string, name: string) => ({
    id,
    ownerId: USER_ID,
    name,
    slug: name.toLowerCase().replace(/\s+/g, '-'),
    publicationStatus: PublicationStatusEnum.PUBLISHED
});

const site = () => env.HOSPEDA_SITE_URL.replace(/\/+$/, '');

/** A harness whose agent tools are the real `explain_restriction`, with outputs captured. */
function restrictionHarness(script: readonly StubAgentStep[]) {
    const h = makeHarness({ script });
    const outputs: unknown[] = [];
    const deps = {
        ...h.deps,
        buildTools: (input: Parameters<typeof h.deps.buildTools>[0]) =>
            buildAgentTools({ ...input, definitions: [explainRestrictionTool] }).map((tool) => ({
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

describe('handleLinkedMessage: restrictions are explained with the exact panel link', () => {
    beforeAll(() => {
        validateApiEnv();
    });

    beforeEach(() => {
        vi.spyOn(AccommodationService.prototype, 'list').mockResolvedValue({
            data: { items: [row(ACCOMMODATION_ID, 'Cabañas del Río')], total: 1 }
        } as never);
        vi.spyOn(VenueService.prototype, 'listOwn').mockResolvedValue({
            data: { listings: [row(VENUE_ID, 'La Parrilla')] }
        } as never);
        vi.spyOn(ExperienceService.prototype, 'listOwn').mockResolvedValue({
            data: { listings: [] }
        } as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('should answer a rename request with the venue datos section link (AC-12)', async () => {
        const url = () => `${site()}/es/mi-cuenta/comercio/venue/${VENUE_ID}/editar/datos/`;
        const { h, deps, outputs } = restrictionHarness([
            {
                toolCalls: [
                    {
                        name: 'explain_restriction',
                        input: {
                            restrictionId: 'rename_listing',
                            vertical: 'venue',
                            listingId: VENUE_ID
                        }
                    }
                ]
            },
            { text: `Es una decisión de Hospeda. Cambialo acá: ${url()}` }
        ]);

        await handleLinkedMessage({
            link: LINK,
            inbound: inbound({ body: 'cambiale el nombre a mi local' }),
            deps
        });

        expect(outputs).toEqual([
            expect.objectContaining({
                decidedByHospeda: true,
                action: expect.objectContaining({ url: url() })
            })
        ]);
        expect(h.sent.at(-1)?.text).toContain(url());
        expect(h.sent.at(-1)?.text).toContain(`/venue/${VENUE_ID}/editar/datos/`);
    });

    it.each([
        ['venue', VENUE_ID, `/es/mi-cuenta/comercio/venue/${VENUE_ID}/editar/promociones/`],
        ['accommodation', ACCOMMODATION_ID, '/es/mi-cuenta/promociones/']
    ])('should say promotions are not available yet and link %s (AC-17)', async (vertical, listingId, path) => {
        const { h, deps, outputs } = restrictionHarness([
            {
                toolCalls: [
                    {
                        name: 'explain_restriction',
                        input: { restrictionId: 'read_promotions', vertical, listingId }
                    }
                ]
            },
            { text: `Todavía no se puede desde el chat. Mirá tus promociones: ${site()}${path}` }
        ]);

        await handleLinkedMessage({
            link: LINK,
            inbound: inbound({ body: '¿tengo promociones activas?' }),
            deps
        });

        expect(outputs).toEqual([
            expect.objectContaining({
                decidedByHospeda: false,
                action: expect.objectContaining({ url: `${site()}${path}` })
            })
        ]);
        expect(h.sent.at(-1)?.text).toContain(`${site()}${path}`);
    });
});
