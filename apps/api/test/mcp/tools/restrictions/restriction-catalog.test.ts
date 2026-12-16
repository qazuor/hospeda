/**
 * HOS-2922 (AC-1 to AC-4) - the restriction catalog: every entry builds a real
 * portal URL for each vertical it declares, none points at the account home,
 * and the approved reasons are exact.
 *
 * @module test/mcp/tools/restrictions/restriction-catalog
 */

import { join } from 'node:path';
import {
    buildPortalUrl,
    type PortalDestination,
    portalDestinationTemplate
} from '@repo/portal-routes';
import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { PORTAL_PAGES_DIR, pageExists } from '../../../../../../scripts/check-portal-routes';
import { updateListingBasicTool } from '../../../../src/mcp/tools/listing/update-listing-basic';
import { MCP_TOOL_DEFINITIONS } from '../../../../src/mcp/tools/registry';
import { resolveRestrictionDestination } from '../../../../src/mcp/tools/restrictions/resolve-restriction';
import {
    isDecidedByHospeda,
    RESTRICTION_CATALOG,
    RESTRICTION_IDS,
    RESTRICTION_KINDS,
    type RestrictionEntry,
    type RestrictionVerticalTarget
} from '../../../../src/mcp/tools/restrictions/restriction-catalog';

const SITE = 'https://hospeda.test';
const LISTING_ID = '11111111-2222-4333-8444-555555555555';
const VERTICALS = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;
const PAGES_ROOT = join(process.cwd(), '..', '..', PORTAL_PAGES_DIR);
const ENTRIES: readonly RestrictionEntry[] = RESTRICTION_IDS.map((id) => RESTRICTION_CATALOG[id]);

/** Every destination an entry can produce, with and without a listing id and a subscription. */
function destinationsOf(entry: RestrictionEntry): PortalDestination[] {
    const found: PortalDestination[] = [];
    for (const vertical of VERTICALS) {
        for (const listingId of [undefined, LISTING_ID]) {
            for (const hasSubscription of [false, true]) {
                const resolved = resolveRestrictionDestination({
                    entry,
                    vertical,
                    listingId,
                    hasSubscription
                });
                expect(resolved.ok).toBe(true);
                if (resolved.ok) {
                    found.push(resolved.destination);
                }
            }
        }
    }
    return found;
}

describe('RESTRICTION_CATALOG', () => {
    it('should have one entry per id, keyed by its own id, with a known kind', () => {
        expect(ENTRIES).toHaveLength(RESTRICTION_IDS.length);
        for (const id of RESTRICTION_IDS) {
            expect(RESTRICTION_CATALOG[id].id).toBe(id);
            expect(RESTRICTION_KINDS).toContain(RESTRICTION_CATALOG[id].kind);
        }
    });

    it('should build a portal URL for every vertical every entry declares (AC-1)', () => {
        let urls = 0;
        for (const entry of ENTRIES) {
            for (const destination of destinationsOf(entry)) {
                const url = buildPortalUrl({ destination, siteUrl: SITE });
                expect(url).toMatch(new RegExp(`^${SITE}/es/(mi-cuenta|planes)/`));
                urls += 1;
            }
        }
        expect(urls).toBe(ENTRIES.length * VERTICALS.length * 4);
    });

    it('should resolve every destination to a page that exists in apps/web', () => {
        for (const entry of ENTRIES) {
            for (const destination of destinationsOf(entry)) {
                const template = portalDestinationTemplate({ destination });
                expect(pageExists({ pagesRoot: PAGES_ROOT, path: template }), template).toBe(true);
            }
        }
    });

    it('should never point at the account home (AC-3)', () => {
        for (const entry of ENTRIES) {
            for (const destination of destinationsOf(entry)) {
                expect(portalDestinationTemplate({ destination })).not.toBe('mi-cuenta');
            }
        }
    });

    it('should point a section entry at the listing editor when the listing is known (AC-6)', () => {
        const resolved = resolveRestrictionDestination({
            entry: RESTRICTION_CATALOG.rename_listing,
            vertical: 'venue',
            listingId: LISTING_ID
        });
        expect(resolved).toEqual({
            ok: true,
            destination: {
                kind: 'listingEditor',
                vertical: 'venue',
                id: LISTING_ID,
                section: 'basicInfo'
            }
        });
    });

    it('should not compile a section the vertical does not have (AC-2)', () => {
        const invalid: RestrictionVerticalTarget<'venue'> = {
            kind: 'editorSection',
            // @ts-expect-error a venue has no `calendar` section
            section: 'calendar'
        };
        expect(invalid.kind).toBe('editorSection');
    });

    it('should keep the approved reasons exactly (AC-4)', () => {
        const approved = {
            rename_listing:
                'El nombre es cómo te encuentran tus clientes y Google; para evitar cambios por error, se cambia desde el panel.',
            change_photos:
                'Las fotos pasan por una revisión antes de publicarse y se ordenan mejor desde el panel.',
            payments_and_plan:
                'Por seguridad, ningún pago, cambio de plan ni baja se hace por chat; lo hacés vos desde tu cuenta, donde ves el precio y confirmás.',
            edit_calendar:
                'El calendario tiene muchas fechas y es fácil equivocarse por chat; se edita desde el panel, donde ves el mes completo.',
            edit_promotion:
                'Las promociones tienen fechas, condiciones y descuentos que conviene ver juntos; se arman desde el panel.',
            change_location:
                'La ubicación define dónde aparecés en el mapa y en las búsquedas por zona; se ajusta desde el panel, donde ves el pin en el mapa.',
            delete_listing:
                'Borrar o archivar una ficha no se puede deshacer fácilmente; para eso entrá al panel. Si solo querés pausarla, te la despublico desde acá.',
            edit_translations:
                'Las traducciones se revisan mejor viendo el texto original al lado; se editan desde el panel.',
            account_security:
                'Por la seguridad de tu cuenta, el email y la contraseña solo se cambian desde la web, con tu sesión iniciada.'
        } as const;
        for (const [id, reason] of Object.entries(approved)) {
            expect(RESTRICTION_CATALOG[id as keyof typeof approved].reason).toBe(reason);
        }
    });

    it('should only offer a registered tool, and never put a link in an offer (HOS-2992)', () => {
        const toolNames = new Set(MCP_TOOL_DEFINITIONS.map((tool) => tool.name));
        const offers = (Object.values(RESTRICTION_CATALOG) as readonly RestrictionEntry[]).flatMap(
            (entry) => (entry.offer === undefined ? [] : [entry.offer])
        );

        expect(offers.length).toBeGreaterThan(0);
        for (const offer of offers) {
            expect(toolNames.has(offer.tool)).toBe(true);
            expect(offer.text).not.toMatch(/https?:|\/es\//);
        }
    });

    it('should never put a link in a reason', () => {
        for (const entry of ENTRIES) {
            expect(entry.reason).not.toMatch(/https?:|\/es\//);
        }
    });

    it('should no longer carry read_promotions: list_promotions ships it (HOS-2925 AC-17)', () => {
        expect(RESTRICTION_IDS as readonly string[]).not.toContain('read_promotions');
        expect(Object.keys(RESTRICTION_CATALOG)).not.toContain('read_promotions');
    });

    it('should present only the missing capabilities as not decided by Hospeda (AC-9)', () => {
        const missing = ENTRIES.filter((entry) => !isDecidedByHospeda({ kind: entry.kind })).map(
            (entry) => entry.id
        );
        expect(missing.sort()).toEqual([]);
    });

    it('should answer the plans of the vertical when there is no subscription (AC-8)', () => {
        const without = resolveRestrictionDestination({
            entry: RESTRICTION_CATALOG.payments_and_plan,
            vertical: 'venue',
            hasSubscription: false
        });
        const withSub = resolveRestrictionDestination({
            entry: RESTRICTION_CATALOG.payments_and_plan,
            vertical: 'venue',
            hasSubscription: true
        });
        expect(without).toEqual({ ok: true, destination: { kind: 'plans', vertical: 'venue' } });
        expect(withSub).toEqual({ ok: true, destination: { kind: 'subscription' } });
    });

    it('should ask for the vertical when the link depends on it', () => {
        expect(
            resolveRestrictionDestination({ entry: RESTRICTION_CATALOG.rename_listing })
        ).toEqual({ ok: false, reason: 'vertical_required' });
    });

    it('should fall back to the listing list for a vertical with no section', () => {
        // Arrange: every vertical has a promotions section since HOS-2705, so the entry
        // is rebuilt without the experience row, as a vertical that had none.
        const entry = {
            ...RESTRICTION_CATALOG.edit_promotion,
            destination: {
                scope: 'perVertical',
                byVertical: {
                    accommodation: { kind: 'page', page: 'promotions' },
                    venue: { kind: 'editorSection', section: 'promotions' }
                }
            }
        } as unknown as typeof RESTRICTION_CATALOG.edit_promotion;

        // Act + Assert
        expect(
            resolveRestrictionDestination({ entry, vertical: 'experience', listingId: LISTING_ID })
        ).toEqual({ ok: true, destination: { kind: 'ownerListings', vertical: 'experience' } });
    });

    it('should send an experience promotion edit to the promotions section of that listing (HOS-2705)', () => {
        expect(
            resolveRestrictionDestination({
                entry: RESTRICTION_CATALOG.edit_promotion,
                vertical: 'experience',
                listingId: LISTING_ID
            })
        ).toEqual({
            ok: true,
            destination: {
                kind: 'listingEditor',
                vertical: 'experience',
                id: LISTING_ID,
                section: 'promotions'
            }
        });
    });
});

describe('RESTRICTION_CATALOG against the tools (R-4)', () => {
    const accepts = (vertical: 'accommodation' | 'venue' | 'experience', field: string) =>
        updateListingBasicTool.inputSchema.safeParse({
            vertical,
            id: LISTING_ID,
            [field]: field === 'name' ? 'Nuevo nombre' : 'MID'
        }).success;

    it('should keep rename_listing only while update_listing_basic cannot rename', () => {
        expect(Object.keys(updateListingBasicTool.inputSchema.shape)).not.toContain('name');
        expect(accepts('venue', 'name')).toBe(false);
    });

    it('should keep edit_listing_price only for the verticals that cannot set a price by chat', () => {
        const entry = RESTRICTION_CATALOG.edit_listing_price;
        expect(entry.destination.scope).toBe('perVertical');
        const declared = Object.keys(
            entry.destination.scope === 'perVertical' ? entry.destination.byVertical : {}
        ).sort();
        expect(declared).toEqual(['accommodation', 'experience']);
        expect(accepts('accommodation', 'priceRange')).toBe(false);
        expect(accepts('experience', 'priceRange')).toBe(false);
        expect(accepts('venue', 'priceRange')).toBe(true);
    });
});
