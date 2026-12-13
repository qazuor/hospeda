/**
 * HOS-2780 PR 2 and PR 3: the reads the API injects into the integration translators.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ readPartnerPresenceKeys: vi.fn() }));

vi.mock('../../src/services/partner-presence/partner-presence-read.service', () => ({
    readPartnerPresenceKeys: mocks.readPartnerPresenceKeys
}));

import { buildIntegrationTranslatorDeps } from '../../src/services/integration/integration-translator-deps';

const OWNER_ID = 'a3e1c2d4-5b6f-4a7e-8c9d-0e1f2a3b4c5d';

beforeEach(() => {
    vi.clearAllMocks();
});

describe('buildIntegrationTranslatorDeps', () => {
    it('builds the listing URLs with the Spanish segments and the market locale', () => {
        // Arrange
        const deps = buildIntegrationTranslatorDeps({ siteUrl: 'https://hospeda.com.ar/' });

        // Act / Assert
        expect(deps.listingPublicUrl?.({ vertical: 'accommodation', slug: 'casa-del-rio' })).toBe(
            'https://hospeda.com.ar/es/alojamientos/casa-del-rio/'
        );
        expect(deps.listingPublicUrl?.({ vertical: 'venue', slug: 'bar' })).toBe(
            'https://hospeda.com.ar/es/comer-y-salir/bar/'
        );
        expect(deps.listingPublicUrl?.({ vertical: 'experience', slug: 'kayak' })).toBe(
            'https://hospeda.com.ar/es/experiencias/kayak/'
        );
        expect(deps.listingPublicUrl?.({ vertical: 'partner', slug: 'bodega sur' })).toBe(
            'https://hospeda.com.ar/es/partners/bodega%20sur/'
        );
    });

    it.each([
        [true, true],
        [false, false]
    ])('reads the partner page from the effective public-page key (%s → %s)', async (publicPage, expected) => {
        // Arrange
        mocks.readPartnerPresenceKeys.mockResolvedValue({ publicPage, carousel: true });
        const deps = buildIntegrationTranslatorDeps({ siteUrl: 'https://hospeda.com.ar' });

        // Act
        const result = await deps.partnerHasPublicPage?.({ ownerUserId: OWNER_ID });

        // Assert
        expect(result).toBe(expected);
        expect(mocks.readPartnerPresenceKeys).toHaveBeenCalledWith({ userId: OWNER_ID });
    });

    it('wires the verticals changeDirection the billing routes plan changes by (PR 3)', () => {
        // Act
        const deps = buildIntegrationTranslatorDeps({ siteUrl: 'https://hospeda.com.ar' });

        // Assert
        expect(deps.changeDirection).toBeTypeOf('function');
    });

    it('wires the verticals listing reader for addon instance verticals (spec 7.13)', () => {
        // Act
        const deps = buildIntegrationTranslatorDeps({ siteUrl: 'https://hospeda.com.ar' });

        // Assert
        expect(deps.listing).toBeTypeOf('function');
    });
});
