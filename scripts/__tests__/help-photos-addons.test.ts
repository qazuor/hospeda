/**
 * HOS-2787 — the help article `photos` says photo packs widen the gallery cap.
 * That is only true while the production catalog sells a pack for each photo
 * limit key, so this ties the article's claim to the catalog.
 */

import { describe, expect, it } from 'vitest';
import { findHelpArticle } from '../../packages/help/src/help-index';
import { PRODUCTION_ADDON_CATALOG } from '../production-catalog/commercial-catalog';

describe('help article photos vs the add-on catalog (HOS-2787)', () => {
    const article = findHelpArticle({ id: 'photos' });
    const photoLimitKeys = (article?.covers ?? [])
        .filter((cover) => cover.startsWith('limit:max_photos_per_'))
        .map((cover) => cover.slice('limit:'.length));

    it('covers the three photo limit keys', () => {
        expect(photoLimitKeys).toHaveLength(3);
    });

    it('has a photo pack add-on raising every limit key it covers, since it says packs widen the cap', () => {
        // Arrange
        const raised = PRODUCTION_ADDON_CATALOG.flatMap((addon) =>
            addon.version.limits.map((limit) => limit.key)
        );

        // Assert
        expect(article?.sections.expect).toMatch(/packs? de fotos/i);
        for (const key of photoLimitKeys) {
            expect(raised).toContain(key);
        }
    });
});
