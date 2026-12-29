/**
 * Acceptance tests — Inicio sidebar (AC-23, AC-24)
 * Tasks: T-033/T-034 (Inicio sidebar items)
 *
 * AC-23: Inicio keeps its dashboard and inbox links and exposes the pending work inbox.
 * AC-24: the inbox item's route === '/notifications'.
 */

import { describe, expect, it } from 'vitest';
import { validatedConfig } from '@/config/ia/validate';

// ---------------------------------------------------------------------------
// AC-23 + AC-24 — Inicio sidebar structure
// ---------------------------------------------------------------------------

describe('AC-23/24 — inicioSidebar structure', () => {
    it('inicioSidebar has exactly 3 items', () => {
        // Arrange
        const sidebar = validatedConfig.sidebars.inicioSidebar;

        // Act
        const itemCount = sidebar.items.length;

        // Assert
        expect(itemCount).toBe(3);
    });

    it('first item is a link with id "dashboard"', () => {
        // Arrange
        const sidebar = validatedConfig.sidebars.inicioSidebar;

        // Act
        const firstItem = sidebar.items[0];

        // Assert
        expect(firstItem).toBeDefined();
        expect(firstItem?.type).toBe('link');
        expect(firstItem?.id).toBe('dashboard');
    });

    it('second item is a link with id "inbox" labeled "Mi inbox (beta)"', () => {
        // Arrange
        const sidebar = validatedConfig.sidebars.inicioSidebar;

        // Act
        const secondItem = sidebar.items[1];

        // Assert
        expect(secondItem).toBeDefined();
        expect(secondItem?.type).toBe('link');
        expect(secondItem?.id).toBe('inbox');
        // Verify the label (AC-23)
        expect(secondItem?.type === 'link' ? secondItem.label : undefined).toBe('Mi inbox (beta)');
    });

    it('AC-24 — inbox item route is "/notifications"', () => {
        // Arrange
        const sidebar = validatedConfig.sidebars.inicioSidebar;
        const inboxItem = sidebar.items[1];

        // Act
        const route = inboxItem?.type === 'link' ? inboxItem.route : undefined;

        // Assert
        expect(route).toBe('/notifications');
    });

    it('links to Pendientes with panel access', () => {
        expect(validatedConfig.sidebars.inicioSidebar.items[2]).toMatchObject({
            type: 'link',
            id: 'pending-work',
            label: 'Pendientes',
            route: '/pendientes',
            permissions: ['ACCESS_PANEL_ADMIN'],
            onMissing: 'hide'
        });
    });

    it('all items are links — no groups or separators in inicioSidebar', () => {
        // Arrange
        const sidebar = validatedConfig.sidebars.inicioSidebar;

        // Act
        const allLinks = sidebar.items.every((item) => item.type === 'link');

        // Assert
        expect(allLinks).toBe(true);
    });

    it('dashboard item has route "/dashboard"', () => {
        // Arrange
        const sidebar = validatedConfig.sidebars.inicioSidebar;
        const dashboardItem = sidebar.items[0];

        // Act
        const route = dashboardItem?.type === 'link' ? dashboardItem.route : undefined;

        // Assert
        expect(route).toBe('/dashboard');
    });
});
