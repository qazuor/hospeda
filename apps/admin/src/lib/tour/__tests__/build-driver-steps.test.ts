/**
 * Unit tests for `buildDriverSteps` (build-driver-steps).
 *
 * Covers:
 * - 'center' target → no `element` in output step.
 * - 'data-tour:<id>' target → `element: '[data-tour="<id>"]'` in output.
 * - Tour text is passed through as authored.
 * - Permission filtering: gated step excluded when user lacks permission.
 * - Permission filtering: gated step included when user has permission.
 * - Ungated steps (no permissions field) are always included.
 * - side/align passed through when present, omitted when absent.
 * - Empty result when all steps filtered by permissions.
 *
 * Pure function — no React, no DOM.
 *
 * @see apps/admin/src/lib/tour/build-driver-steps.ts
 * @see SPEC-174 §7.3
 */

import { PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tour } from '@/config/ia/tour.schema';
import type { IsPermissionGateGrantedInput } from '@/lib/nav/permission-visibility';

// ---------------------------------------------------------------------------
// Mock isPermissionGateGranted — controls permission outcomes in tests.
// Must be declared before any module imports that depend on it.
// ---------------------------------------------------------------------------

const mockIsPermissionGateGranted = vi.fn((_input: IsPermissionGateGrantedInput) => true);

vi.mock('@/lib/nav/permission-visibility', () => ({
    isPermissionGateGranted: (input: IsPermissionGateGrantedInput) =>
        mockIsPermissionGateGranted(input)
}));

// ---------------------------------------------------------------------------
// Import under test (after mocks)
// ---------------------------------------------------------------------------

import { buildDriverSteps } from '../build-driver-steps';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A simple tour with one centered step and one data-tour step. */
const BASIC_TOUR: Tour = {
    id: 'host.welcome',
    roles: ['HOST'],
    kind: 'welcome',
    version: 1,
    trigger: 'auto-first-visit',
    showWelcomeModal: true,
    steps: [
        {
            id: 'greeting',
            target: 'center',
            title: 'Greeting title',
            body: 'Greeting body'
        },
        {
            id: 'main-menu',
            target: 'data-tour:main-menu',
            title: 'Menu title',
            body: 'Menu body',
            side: 'bottom',
            align: 'start'
        }
    ]
};

/** A tour with a gated step. */
const GATED_TOUR: Tour = {
    id: 'host.misAlojamientos',
    roles: ['HOST'],
    kind: 'contextual',
    route: '/catalogo/alojamientos',
    version: 1,
    trigger: 'auto-first-visit',
    showWelcomeModal: false,
    steps: [
        {
            id: 'ungated',
            target: 'center',
            title: 'Ungated title',
            body: 'Ungated body'
        },
        {
            id: 'gated',
            target: 'data-tour:sidebar',
            title: 'Gated title',
            body: 'Gated body',
            permissions: ['ACCOMMODATION_VIEW_OWN']
        }
    ]
};

describe('buildDriverSteps', () => {
    beforeEach(() => {
        // By default, grant all permissions.
        mockIsPermissionGateGranted.mockReturnValue(true);
    });

    // -------------------------------------------------------------------------
    // Target mapping
    // -------------------------------------------------------------------------

    it('omits `element` for a center target', () => {
        // Arrange
        const steps = buildDriverSteps({
            tour: BASIC_TOUR,
            userPermissions: []
        });

        // Assert — first step is 'center', so no element key
        expect(steps[0]).not.toHaveProperty('element');
    });

    it('maps data-tour:<id> target to [data-tour="<id>"] CSS selector', () => {
        // Arrange
        const steps = buildDriverSteps({
            tour: BASIC_TOUR,
            userPermissions: []
        });

        // Assert — second step has element selector
        expect(steps[1]).toHaveProperty('element', '[data-tour="main-menu"]');
    });

    it('maps data-tour:sidebar target correctly', () => {
        const tour: Tour = {
            id: 'test',
            roles: ['ADMIN'],
            kind: 'contextual',
            route: '/catalogo/alojamientos',
            version: 1,
            trigger: 'auto-first-visit',
            showWelcomeModal: false,
            steps: [
                {
                    id: 's1',
                    target: 'data-tour:sidebar',
                    title: 'T',
                    body: 'B'
                }
            ]
        };
        const steps = buildDriverSteps({ tour, userPermissions: [] });
        expect(steps[0]).toHaveProperty('element', '[data-tour="sidebar"]');
    });

    // -------------------------------------------------------------------------
    // Locale resolution
    // -------------------------------------------------------------------------

    it('uses the configured title and body', () => {
        const steps = buildDriverSteps({ tour: BASIC_TOUR, userPermissions: [] });
        expect(steps[0].popover.title).toBe('Greeting title');
        expect(steps[0].popover.description).toBe('Greeting body');
    });

    // -------------------------------------------------------------------------
    // Side / align pass-through
    // -------------------------------------------------------------------------

    it('passes through side when present', () => {
        const steps = buildDriverSteps({ tour: BASIC_TOUR, userPermissions: [] });
        // Second step has side: 'bottom'
        expect(steps[1].popover.side).toBe('bottom');
    });

    it('passes through align when present', () => {
        const steps = buildDriverSteps({ tour: BASIC_TOUR, userPermissions: [] });
        // Second step has align: 'start'
        expect(steps[1].popover.align).toBe('start');
    });

    it('omits side when not specified', () => {
        const steps = buildDriverSteps({ tour: BASIC_TOUR, userPermissions: [] });
        // First step has no side
        expect(steps[0].popover).not.toHaveProperty('side');
    });

    it('omits align when not specified', () => {
        const steps = buildDriverSteps({ tour: BASIC_TOUR, userPermissions: [] });
        // First step has no align
        expect(steps[0].popover).not.toHaveProperty('align');
    });

    // -------------------------------------------------------------------------
    // Permission filtering — gated steps
    // -------------------------------------------------------------------------

    it('includes a gated step when the user has permission', () => {
        // Arrange — mock grants the gated step
        mockIsPermissionGateGranted.mockImplementation(function ({ gate }) {
            if (!gate) return true;
            return true; // grant all
        });

        const steps = buildDriverSteps({
            tour: GATED_TOUR,
            userPermissions: [PermissionEnum.ACCOMMODATION_VIEW_OWN]
        });

        // Both ungated + gated steps included
        expect(steps).toHaveLength(2);
    });

    it('excludes a gated step when the user lacks permission', () => {
        // Arrange — deny the gated step (has permissions field), allow ungated
        mockIsPermissionGateGranted.mockImplementation(function ({ gate }) {
            if (!gate) return true;
            return false; // deny gated
        });

        const steps = buildDriverSteps({
            tour: GATED_TOUR,
            userPermissions: []
        });

        // Only the ungated step
        expect(steps).toHaveLength(1);
        expect(steps[0].popover.title).toBe('Ungated title');
    });

    it('returns empty array when all steps are filtered by permissions', () => {
        // Arrange — deny everything
        mockIsPermissionGateGranted.mockReturnValue(false);

        const allGatedTour: Tour = {
            id: 'all-gated',
            roles: ['ADMIN'],
            kind: 'contextual',
            route: '/clientes/usuarios',
            version: 1,
            trigger: 'auto-first-visit',
            showWelcomeModal: false,
            steps: [
                {
                    id: 'g1',
                    target: 'center',
                    title: 'G1',
                    body: 'G1 body',
                    permissions: ['USER_READ_ALL']
                },
                {
                    id: 'g2',
                    target: 'data-tour:sidebar',
                    title: 'G2',
                    body: 'G2 body',
                    permissions: ['USER_READ_ALL']
                }
            ]
        };

        const steps = buildDriverSteps({ tour: allGatedTour, userPermissions: [] });
        expect(steps).toHaveLength(0);
    });

    it('always includes ungated steps regardless of user permissions', () => {
        // Arrange — deny all gated steps
        mockIsPermissionGateGranted.mockImplementation(function ({ gate }) {
            return !gate; // ungated → true, gated → false
        });

        const steps = buildDriverSteps({
            tour: BASIC_TOUR,
            userPermissions: []
        });

        // BASIC_TOUR has no gated steps → both should be included
        expect(steps).toHaveLength(2);
    });

    // -------------------------------------------------------------------------
    // Output shape
    // -------------------------------------------------------------------------

    it('produces the correct output shape for a center step', () => {
        const steps = buildDriverSteps({ tour: BASIC_TOUR, userPermissions: [] });
        expect(steps[0]).toStrictEqual({
            popover: {
                title: 'Greeting title',
                description: 'Greeting body'
            }
        });
    });

    it('produces the correct output shape for a data-tour step with side/align', () => {
        const steps = buildDriverSteps({ tour: BASIC_TOUR, userPermissions: [] });
        expect(steps[1]).toStrictEqual({
            element: '[data-tour="main-menu"]',
            popover: {
                title: 'Menu title',
                description: 'Menu body',
                side: 'bottom',
                align: 'start'
            }
        });
    });
});
