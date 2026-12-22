/**
 * @file seo-editor-manual-pairs.guard.test.ts
 * @description Keeps every admin PUT/PATCH that can carry a SeoEditor
 * `seoI18n` recording the changed pairs as MANUAL (HOS-3199).
 *
 * The SeoEditor saves `seoI18n` through the entity PATCH of a destination, an
 * event or a post. If a handler stops calling `prepareStaffSeoI18nPairs`
 * before the service update and `apply` after it, a hand-typed SEO value
 * again carries no `translationMeta`, and a cleared one is refilled by the
 * next batch. Nothing else fails in that case: the update still succeeds.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROUTES_DIR = resolve(__dirname, '../../src/routes');
const HANDLERS = ['destination', 'event', 'post'].flatMap((entity) =>
    ['patch', 'update'].map((file) => `${entity}/admin/${file}.ts`)
);

describe('SeoEditor seoI18n edits are recorded as MANUAL pairs (HOS-3199)', () => {
    it.each(HANDLERS)('%s prepares before the update and applies after it', (file) => {
        // Arrange
        const source = readFileSync(resolve(ROUTES_DIR, file), 'utf8');
        const entity = file.split('/')[0];

        // Act
        const prepareAt = source.search(
            new RegExp(`prepareStaffSeoI18nPairs\\(\\{\\s*entityType: '${entity}'`)
        );
        const updateAt = source.search(/Service\.update\(/);
        const applyAt = source.search(/seoPairs\.apply\(\{ updated: result\.data \}\)/);

        // Assert
        expect(prepareAt).toBeGreaterThan(-1);
        expect(updateAt).toBeGreaterThan(prepareAt);
        expect(applyAt).toBeGreaterThan(updateAt);
        expect(source).toMatch(/return entity;/);
    });
});
