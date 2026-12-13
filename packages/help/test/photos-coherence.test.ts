/**
 * HOS-2787 — the `photos` article must not contradict itself about the gallery
 * cap: if "Qué esperar" says photo packs widen it, "Qué NO esperar" cannot say a
 * plan change is the only way to widen it.
 *
 * @module test/photos-coherence
 */

import { describe, expect, it } from 'vitest';
import { findHelpArticle } from '../src/help-index';

describe('photos article coherence (HOS-2787)', () => {
    const article = findHelpArticle({ id: 'photos' });

    it('mentions photo packs in "Qué esperar" and keeps "Qué NO esperar" consistent with them', () => {
        // Arrange
        const expectText = article?.sections.expect ?? '';
        const notExpectText = article?.sections.notExpect ?? '';

        // Assert
        expect(expectText).toMatch(/packs? de fotos/i);
        expect(notExpectText).toMatch(/packs? de fotos/i);
    });
});
