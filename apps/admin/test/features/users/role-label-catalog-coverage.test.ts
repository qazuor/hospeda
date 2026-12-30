/**
 * Guard: every `RoleEnum` value has a label in the panel, which is Spanish only (HOS-296).
 *
 * This exists because nothing else catches a role without a label, which is exactly
 * what happened to the former owner role:
 *
 * - `buildRoleLabelKey` interpolates the role into the key string and casts
 *   the result `as TranslationKey`, so the compiler cannot check it.
 * - `UserRolesCard.test.tsx` stubs `t` to echo its argument, so it asserts on
 *   the KEY, never on a resolved label.
 *
 * The symptom of the gap is silent in every one of those layers and visible
 * only in the browser, as a raw dotted key rendered where a role name belongs.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoleEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildRoleLabelKey } from '@/features/users/utils/role-label';

// Resolve locale JSON relative to the monorepo root — crossing the package
// boundary with a bare import is not reliable under Vite's ESM context.
const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../../../../../..');
const i18nBase = path.join(repoRoot, 'packages/i18n/src/locales');

const adminPages: Record<string, unknown> = JSON.parse(
    readFileSync(path.join(i18nBase, 'es/admin-pages.json'), 'utf8')
);

/** Resolves a dot-notation key against a nested object. */
const resolveKey = (params: { obj: Record<string, unknown>; key: string }): unknown =>
    params.key.split('.').reduce<unknown>((current, part) => {
        if (current && typeof current === 'object' && !Array.isArray(current)) {
            return (current as Record<string, unknown>)[part];
        }
        return undefined;
    }, params.obj);

describe('role label catalogue coverage (HOS-296)', () => {
    it.each(Object.values(RoleEnum))('has a name for %s', (role) => {
        // The key under test is the one the app actually builds, not a literal re-written
        // here: a change to `buildRoleLabelKey` must break this test, not slip past it.
        const key = buildRoleLabelKey({ role });
        // The JSON has no `admin-pages` root object; the namespace IS the filename.
        const value = resolveKey({ obj: adminPages, key: key.replace(/^admin-pages\./, '') });

        expect(typeof value, `missing i18n key "${key}"`).toBe('string');
        expect((value as string).trim().length).toBeGreaterThan(0);
    });
});
