/**
 * @file llms-catalog.test.ts
 * @description Row-level predicates of the llms catalog (HOS-3085): what counts
 * as publicly listed, and which slugs may be written into a URL.
 */

import { describe, expect, it } from 'vitest';
import { isPubliclyListed, isSafeSlug } from '../../../src/lib/seo/llms-catalog';

describe('isPubliclyListed', () => {
    it.each([
        [{}, true],
        [{ publicationStatus: 'PUBLISHED' }, true],
        [{ publicationStatus: 'DRAFT' }, false],
        [{ publicationStatus: 'UNPUBLISHED_BY_BILLING' }, false],
        [{ visibility: 'PUBLIC', lifecycleState: 'ACTIVE' }, true],
        [{ visibility: 'PRIVATE' }, false],
        [{ visibility: 'RESTRICTED' }, false],
        [{ lifecycleState: 'DRAFT' }, false],
        [{ lifecycleState: 'ARCHIVED' }, false]
    ])('%j → %s', (item, expected) => {
        expect(isPubliclyListed(item)).toBe(expected);
    });
});

describe('isSafeSlug', () => {
    it.each([
        ['colon', true],
        ['casa-de-campo-2', true],
        ['../admin', false],
        ['a/b', false],
        ['con espacio', false],
        ['Mayus', false],
        ['x)](https://evil.example', false],
        ['', false]
    ])('%j → %s', (slug, expected) => {
        expect(isSafeSlug(slug)).toBe(expected);
    });
});
