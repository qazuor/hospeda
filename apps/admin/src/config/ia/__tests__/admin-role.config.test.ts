/**
 * IA config tests for the ADMIN role (SPEC-164 T-004 / AC-18)
 *
 * Asserts:
 *   1. The menu and the phone bar hold every section; which ones an ADMIN sees is a matter of
 *      permissions, checked in `test/config/ia/final-menu.config.test.ts`.
 *   2. The phone bar holds nothing the menu does not.
 *   3. The full config passes the boot validation.
 *
 * Strategy:
 *   - Import adminRole directly (pure config, no side effects).
 *   - Import rawConfig + AdminIAConfigSchema to exercise the full boot validation.
 *   - Keep assertions data-driven so adding/removing future sections
 *     produces a clear, actionable failure message.
 *
 * @see apps/admin/src/config/ia/roles/admin.ts   — subject under test
 * @see apps/admin/src/config/ia/schema.ts         — AdminIAConfigSchema
 * @see SPEC-164 T-004 / AC-4 / AC-18
 */

import { describe, expect, it } from 'vitest';
import { rawConfig } from '../index';
import { adminRole } from '../roles/admin';
import { AdminIAConfigSchema } from '../schema';

// ============================================================================
// CONSTANTS
// ============================================================================

/** Sections expected to be in the ADMIN menu. */
const EXPECTED_ADMIN_MAIN_MENU = [
    'inicio',
    'catalogo',
    'contenido',
    'comunicacion',
    'clientes',
    'ia',
    'plataforma',
    'analisis'
] as const;

// ============================================================================
// TESTS
// ============================================================================

describe('ADMIN role IA config (SPEC-164 T-004)', () => {
    // ── 1. Expected sections are still present ───────────────────────────────

    it('mainMenu still contains every expected section', () => {
        for (const section of EXPECTED_ADMIN_MAIN_MENU) {
            expect(
                adminRole.mainMenu,
                `Expected section '${section}' to be in ADMIN mainMenu`
            ).toContain(section);
        }
    });

    it('mobile.bottomNav still contains every expected section', () => {
        for (const section of EXPECTED_ADMIN_MAIN_MENU) {
            expect(
                adminRole.mobile?.bottomNav,
                `Expected section '${section}' to be in ADMIN mobile.bottomNav`
            ).toContain(section);
        }
    });

    // ── 2. mainMenu and bottomNav are in sync (boot-validation invariant) ────

    it('every bottomNav entry is present in mainMenu (schema superRefine contract)', () => {
        const mainMenuSet = new Set(adminRole.mainMenu);
        for (const entry of adminRole.mobile?.bottomNav ?? []) {
            expect(
                mainMenuSet.has(entry),
                `bottomNav entry '${entry}' is not in mainMenu — violates schema superRefine`
            ).toBe(true);
        }
    });

    // ── 3. Boot-time AdminIAConfigSchema validation passes ───────────────────

    it('full rawConfig passes AdminIAConfigSchema validation after T-004 change', () => {
        const result = AdminIAConfigSchema.safeParse(rawConfig);
        expect(
            result.success,
            result.success ? '' : JSON.stringify(result.error?.issues, null, 2)
        ).toBe(true);
    });
});
