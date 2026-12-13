/**
 * @file PlanEntitlementGate.test.tsx
 * @description Tests for PlanEntitlementGate component.
 * Verifies entitled vs locked state rendering, loading behavior, and upgrade CTA.
 *
 * Also holds the HOS-1809 regression (merged from the former
 * `test/components/PlanEntitlementGate.test.tsx`, HOS-2864): the default locked state
 * shows upgrade copy that matches the gated entitlement, not always the
 * rich-description copy. Those cases assert the i18n KEY, so the `t` mock returns the
 * key instead of the fallback while `i18nMode.returnKey` is set.
 */

import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanEntitlementGate } from '@/components/host/editor/PlanEntitlementGate.client';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const i18nMode = vi.hoisted(() => ({ returnKey: false }));

let mockHas = vi.fn((_key: string) => false);
let mockIsLoading = false;
let mockError: Error | null = null;

vi.mock('@/hooks/useMyEntitlements', () => ({
    useMyEntitlements: () => ({
        has: mockHas,
        isLoading: mockIsLoading,
        error: mockError,
        limit: vi.fn(() => -1),
        plan: null
    })
}));

vi.mock('@/lib/i18n', () => ({
    createTranslations: () => ({
        t: (key: string, fallback?: string) => (i18nMode.returnKey ? key : (fallback ?? key)),
        tPlural: vi.fn()
    })
}));

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PlanEntitlementGate', () => {
    beforeEach(() => {
        mockHas = vi.fn((_key: string) => false);
        mockIsLoading = false;
        mockError = null;
    });

    it('renders children when user has the entitlement', () => {
        mockHas = vi.fn((key: string) => key === 'can_use_rich_description');

        render(
            <PlanEntitlementGate entitlementKey="can_use_rich_description">
                <div data-testid="gated-content">Rich Editor</div>
            </PlanEntitlementGate>
        );

        expect(screen.getByTestId('gated-content')).toBeInTheDocument();
        expect(screen.getByText('Rich Editor')).toBeInTheDocument();
    });

    it('renders locked state when user lacks the entitlement', () => {
        mockHas = vi.fn(() => false);

        render(
            <PlanEntitlementGate
                entitlementKey="ai_faq_draft"
                upgradeUrl="/suscriptores/precios/"
            >
                <div data-testid="gated-content">Rich Editor</div>
            </PlanEntitlementGate>
        );

        // Children should NOT be rendered
        expect(screen.queryByTestId('gated-content')).not.toBeInTheDocument();
        // Upgrade link should be visible
        expect(screen.getByText(/Mejorar plan/i)).toBeInTheDocument();
        expect(screen.getByRole('link')).toHaveAttribute('href', '/suscriptores/precios/');
    });

    it('renders custom fallback when provided and entitlement is missing', () => {
        mockHas = vi.fn(() => false);

        render(
            <PlanEntitlementGate
                entitlementKey="can_use_rich_description"
                fallback={<div data-testid="custom-fallback">Custom locked state</div>}
            >
                <div data-testid="gated-content">Rich Editor</div>
            </PlanEntitlementGate>
        );

        expect(screen.queryByTestId('gated-content')).not.toBeInTheDocument();
        expect(screen.getByTestId('custom-fallback')).toBeInTheDocument();
        expect(screen.getByText('Custom locked state')).toBeInTheDocument();
    });

    it('shows children while loading (fail-open during load)', () => {
        mockIsLoading = true;

        render(
            <PlanEntitlementGate entitlementKey="can_use_rich_description">
                <div data-testid="gated-content">Rich Editor</div>
            </PlanEntitlementGate>
        );

        // During loading, children are shown to avoid layout flash
        expect(screen.getByTestId('gated-content')).toBeInTheDocument();
    });

    it('renders fallback on error (fail-safe)', () => {
        mockError = new Error('Network error');

        render(
            <PlanEntitlementGate
                entitlementKey="can_use_rich_description"
                upgradeUrl="/suscriptores/precios/"
            >
                <div data-testid="gated-content">Rich Editor</div>
            </PlanEntitlementGate>
        );

        expect(screen.queryByTestId('gated-content')).not.toBeInTheDocument();
        // Should show the default fallback with upgrade link
        expect(screen.getByRole('link')).toHaveAttribute('href', '/suscriptores/precios/');
    });

    it('renders without upgrade link when upgradeUrl is not provided', () => {
        mockHas = vi.fn(() => false);

        render(
            <PlanEntitlementGate entitlementKey="can_use_rich_description">
                <div data-testid="gated-content">Rich Editor</div>
            </PlanEntitlementGate>
        );

        expect(screen.queryByTestId('gated-content')).not.toBeInTheDocument();
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
});

describe('PlanEntitlementGate default fallback copy', () => {
    beforeEach(() => {
        i18nMode.returnKey = true;
        mockHas = vi.fn((_key: string) => false);
    });

    afterEach(() => {
        i18nMode.returnKey = false;
    });

    it('shows calendar upgrade copy for can_use_calendar', () => {
        // Arrange + Act
        render(
            <PlanEntitlementGate entitlementKey="can_use_calendar">
                <span>children</span>
            </PlanEntitlementGate>
        );

        // Assert
        expect(screen.getByText('host.properties.editor.entitlement.calendarNudge')).toBeTruthy();
        expect(
            screen.queryByText('host.properties.editor.entitlement.richDescriptionNudge')
        ).toBeNull();
    });

    it('keeps rich-description copy for can_use_rich_description', () => {
        render(
            <PlanEntitlementGate entitlementKey="can_use_rich_description">
                <span>children</span>
            </PlanEntitlementGate>
        );

        expect(
            screen.getByText('host.properties.editor.entitlement.richDescriptionNudge')
        ).toBeTruthy();
    });

    it('falls back to generic copy for an unmapped entitlement', () => {
        render(
            <PlanEntitlementGate entitlementKey="something_else">
                <span>children</span>
            </PlanEntitlementGate>
        );

        expect(screen.getByText('host.properties.editor.entitlement.genericNudge')).toBeTruthy();
    });

    it('renders children when the entitlement is present', () => {
        mockHas = vi.fn((_key: string) => true);

        render(
            <PlanEntitlementGate entitlementKey="can_use_calendar">
                <span>children</span>
            </PlanEntitlementGate>
        );

        expect(screen.getByText('children')).toBeTruthy();
    });
});
