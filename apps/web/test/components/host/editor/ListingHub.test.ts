/**
 * @file ListingHub.test.ts
 * @description Source-level guards for the listing hub template (HOS-2756 P4).
 * Vitest cannot render `.astro`; the block order, tiles and rows are covered by
 * `listing-hub-model.test.ts`, so these assert only what is textual.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
    resolve(__dirname, '../../../../src/components/host/editor/ListingHub.astro'),
    'utf8'
);
const CSS = readFileSync(
    resolve(__dirname, '../../../../src/components/host/editor/ListingHub.module.css'),
    'utf8'
);

describe('ListingHub.astro', () => {
    it('renders the blocks in the model order, not in a hand-written one', () => {
        expect(SOURCE).toContain('model.blockOrder.map');
    });

    it('opens the public page in a new tab, safely', () => {
        expect(SOURCE).toContain('target="_blank"');
        expect(SOURCE).toContain('rel="noopener noreferrer"');
        expect(SOURCE).toContain('account.hub.viewAsTourist');
    });

    it('uses one native details for the full list, with the plural count', () => {
        expect(SOURCE.match(/<details\s/g)).toHaveLength(1);
        expect(SOURCE).toContain("tPlural('account.hub.allSections'");
    });

    it('shows the empty state only from the model', () => {
        expect(SOURCE).toContain('model.toAttend.isEmpty');
        expect(SOURCE).toContain('account.hub.nothingPending');
    });

    it('says why a listing is down and does not claim nothing is pending (P-062, P-050)', () => {
        expect(SOURCE).toContain('takenDownPlansHref && (');
        expect(SOURCE).toContain(
            'model.toAttend.isEmpty && !takenDownPlansHref && pendingCount === 0'
        );
        expect(SOURCE).toContain("tPlural('account.hub.reservationsToAnswer', pendingCount)");
    });

    it('points at the preview link instead of promising a page later (P-071)', () => {
        expect(SOURCE).toContain(
            "hasPreviewLink ? 'account.hub.previewHint' : 'account.hub.notPublishedYet'"
        );
    });

    it('shows the plan lock on a tile as an icon plus words', () => {
        expect(SOURCE).toMatch(
            /\{tile\.lock && \([\s\S]*?<LockIcon size="sm" aria-hidden="true" \/>[\s\S]*?t\(tile\.lock\.labelKey/
        );
    });

    it('keeps big targets and readable text', () => {
        expect(CSS).toContain('min-block-size: 3.5rem');
        expect(CSS).toContain('var(--text-body-lg)');
    });
});
