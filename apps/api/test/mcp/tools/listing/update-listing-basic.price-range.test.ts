/**
 * HOS-2910 (HOS-2922 AC-14) - `update_listing_basic` accepts `priceRange` for a
 * venue only; the write goes through a preview with Enviar/Cancelar, and the
 * preview names the tier in Spanish.
 *
 * @module test/mcp/tools/listing/update-listing-basic.price-range
 */

import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { updateListingBasicTool } from '../../../../src/mcp/tools/listing/update-listing-basic';
import { parseToolInput } from '../../../../src/mcp/tools/run-tool';
import { buildWhatsAppToolContext } from '../../../../src/whatsapp/agent/channel-context';
import { buildWritePreview } from '../../../../src/whatsapp/agent/write-preview';

const writes = vi.hoisted(() => ({
    authorizeOwnerEdit: vi.fn(),
    writeAccommodationPatch: vi.fn(),
    writeScheduledPatch: vi.fn()
}));
vi.mock('../../../../src/mcp/tools/listing/listing-owner-write', () => writes);
vi.mock('../../../../src/mcp/tools/listing/get-listing', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../src/mcp/tools/listing/get-listing')>()),
    readOwnListingDetail: vi.fn(async () => ({ data: { id: 'read-back' } }))
}));

const LISTING = '22222222-3333-4444-8555-666666666666';
const actor = {
    id: '8d0e1f0c-1111-4222-8333-944455556666',
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;
const context = buildWhatsAppToolContext({ locale: 'es' });

const parse = (input: Record<string, unknown>) =>
    parseToolInput({ definition: updateListingBasicTool, input, locale: 'es' });

describe('update_listing_basic priceRange (HOS-2910)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        writes.authorizeOwnerEdit.mockResolvedValue(undefined);
        writes.writeScheduledPatch.mockResolvedValue(undefined);
    });

    it('should accept every price tier for a venue', () => {
        for (const priceRange of ['BUDGET', 'MID', 'HIGH', 'PREMIUM']) {
            expect(parse({ vertical: 'venue', id: LISTING, priceRange }).ok).toBe(true);
        }
    });

    it('should reject a tier that does not exist', () => {
        expect(parse({ vertical: 'venue', id: LISTING, priceRange: 'CHEAP' }).ok).toBe(false);
    });

    it.each([
        'accommodation',
        'experience'
    ])('should reject priceRange for %s (AC-14)', (vertical) => {
        const outcome = parse({ vertical, id: LISTING, priceRange: 'MID' });

        expect(outcome.ok).toBe(false);
    });

    it('should send the tier to the venue write, and only when the handler runs', async () => {
        const result = await updateListingBasicTool.handler({
            actor,
            context,
            input: { vertical: 'venue', id: LISTING, priceRange: 'MID' }
        } as never);

        expect(result).toEqual({ data: { id: 'read-back' } });
        expect(writes.writeScheduledPatch).toHaveBeenCalledWith(
            expect.objectContaining({ patch: { priceRange: 'MID' } })
        );
    });

    it('should preview the tier in Spanish and not write anything (AC-14)', async () => {
        const result = await buildWritePreview({
            definition: updateListingBasicTool,
            actor,
            input: { vertical: 'venue', id: LISTING, priceRange: 'MID' },
            context,
            deps: { readListingName: async () => ({ ok: true, name: 'La Parrilla' }) }
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewText).toContain('Nivel de precio: Moderado');
        expect(writes.writeScheduledPatch).not.toHaveBeenCalled();
    });

    it('should point a refused accommodation price to the pricing section', async () => {
        const link = updateListingBasicTool.refusalAction?.({
            error: { code: ServiceErrorCode.VALIDATION_ERROR, message: 'x' },
            input: { vertical: 'accommodation', id: LISTING, priceRange: 'MID' }
        });

        expect(link?.destination).toMatchObject({
            kind: 'listingEditor',
            vertical: 'accommodation',
            section: 'capacityPricing'
        });
    });
});
