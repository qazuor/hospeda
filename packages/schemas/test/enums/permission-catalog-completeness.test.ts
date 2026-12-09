/**
 * Completeness of the permission catalog (HOS-2799 F3).
 *
 * Replaces the per-ticket `permission-hos<n>.test.ts` files, which asserted
 * literal enum values one ticket at a time. Those were change detectors: they
 * failed on any rename and said nothing about whether the catalog stayed
 * coherent. This file asserts the structural invariants instead:
 *
 * - every `PermissionEnum` member resolves to a real `PermissionCategoryEnum`;
 * - the category map holds exactly the enum's values, with no stray keys;
 * - enum values are unique, so two members cannot share one permission string;
 * - every value matches `permission-values.frozen.json`, so a rename of a string
 *   stored in live `role_permission` rows cannot pass unnoticed.
 *
 * The camelCase/dotted naming rule lives in `permission-naming-convention.guard.test.ts`
 * and the `SYSTEM` fallback freeze in `test/utils/permission-system-fallback.guard.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { PermissionCategoryEnum, PermissionEnum } from '../../src/enums/permission.enum.js';
import { PERMISSION_TO_CATEGORY } from '../../src/utils/permission-grouping.js';
import FROZEN_VALUES from './permission-values.frozen.json' with { type: 'json' };

const MEMBER_VALUES = Object.values(PermissionEnum) as readonly PermissionEnum[];
const CATEGORY_VALUES: ReadonlySet<string> = new Set(Object.values(PermissionCategoryEnum));

describe('permission catalog completeness', () => {
    it('maps every PermissionEnum member to a PermissionCategoryEnum value', () => {
        const unmapped = MEMBER_VALUES.filter(
            (permission) => !CATEGORY_VALUES.has(PERMISSION_TO_CATEGORY[permission])
        );

        expect(MEMBER_VALUES.length).toBeGreaterThan(0);
        expect(unmapped).toEqual([]);
    });

    it('has no category-map key that is not a PermissionEnum value', () => {
        const members = new Set<string>(MEMBER_VALUES);
        const stray = Object.keys(PERMISSION_TO_CATEGORY).filter((key) => !members.has(key));

        expect(stray).toEqual([]);
        expect(Object.keys(PERMISSION_TO_CATEGORY)).toHaveLength(members.size);
    });

    it('gives every PermissionEnum member a unique permission string', () => {
        const duplicates = MEMBER_VALUES.filter(
            (value, index) => MEMBER_VALUES.indexOf(value) !== index
        );

        expect(duplicates).toEqual([]);
    });

    // The per-ticket files this replaces did one useful thing: a renamed value
    // failed them. A value is the string stored in live `role_permission` rows,
    // and every other test resolves permissions by enum MEMBER, so a rename
    // would pass everything and orphan production grants. This frozen list is
    // that detector for the whole catalog. Adding a permission: append its value
    // to `permission-values.frozen.json` (kept sorted). Renaming or removing one
    // needs a data migration for `role_permission` first (packages/seed/CLAUDE.md).
    it('keeps every permission string identical to the frozen list', () => {
        const actual = [...new Set<string>(MEMBER_VALUES)].sort();
        const frozen = [...FROZEN_VALUES].sort();

        const added = actual.filter((value) => !frozen.includes(value));
        const removed = frozen.filter((value) => !actual.includes(value));

        expect(
            { added, removed },
            'PermissionEnum values drifted from permission-values.frozen.json'
        ).toEqual({ added: [], removed: [] });
    });
});
