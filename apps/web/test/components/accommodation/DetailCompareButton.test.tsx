/**
 * @file DetailCompareButton.test.tsx
 * @description Unit tests for the DetailCompareButton React island (HOS-85 T-010).
 *
 * Coverage:
 * - Render: shows "Agregar a comparación" when the accommodation is not yet
 *   in the comparison list.
 * - Toggle: clicking adds the accommodation and flips the label to
 *   "En comparación"; clicking again removes it and restores the original
 *   label.
 * - Blocked / upsell (free / anonymous plan): catalog badge and plans popover.
 * - Blocked / limit (at per-plan cap): warning toast.
 *
 * Unlike CompareButton.test.tsx (which mocks `useCompareGuard` wholesale),
 * this suite exercises the REAL `useCompareGuard` + compare-store so the
 * add/remove/label-switch reactivity is verified end to end. Only
 * `useMyEntitlements` (the network-backed leaf) is mocked, mirroring
 * `useCompareGuard.test.ts`.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import type { DetailCompareButtonProps } from '../../../src/components/accommodation/DetailCompareButton.client';
import { DetailCompareButton } from '../../../src/components/accommodation/DetailCompareButton.client';
import { COMPARE_ENTITLEMENT_KEY, COMPARE_LIMIT_KEY } from '../../../src/hooks/useCompareGuard';
import { addToCompare, clearCompare } from '../../../src/store/compare-store';

const cssSrc = readFileSync(
    resolve(__dirname, '../../../src/components/accommodation/DetailCompareButton.module.css'),
    'utf8'
);

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('../../../src/lib/i18n', () => {
    const interpolate = (text: string, params?: Record<string, unknown>): string => {
        if (!params) return text;
        return Object.entries(params).reduce(
            (acc, [paramKey, paramValue]) => acc.replaceAll(`{{${paramKey}}}`, String(paramValue)),
            text
        );
    };
    const t = (key: string, fallback?: string, params?: Record<string, unknown>): string =>
        interpolate(
            key === 'common.card.compareUsage'
                ? 'Comparás {{count}} de {{max}}'
                : key === 'accommodations.comparison.gate.benefit'
                  ? 'Compare up to {{count}} with {{plan}}'
                  : key === 'accommodations.comparison.gate.signUpBenefit'
                    ? 'Sign up free and compare up to {{count}}'
                    : key === 'accommodations.comparison.gate.upgradeHint'
                      ? 'With {{plan}} up to {{count}}.'
                      : key === 'accommodations.comparison.gate.upgradeHintUnlimited'
                        ? 'With {{plan}} unlimited.'
                        : key === 'accommodations.comparison.gate.signUpBenefitUnlimited'
                          ? 'Sign up free and compare unlimited'
                          : (fallback ?? key),
            params
        );
    const tPlural = (key: string, count: number, params?: Record<string, unknown>): string =>
        t(key, undefined, { ...params, count });
    return {
        createT: (_locale: string) => t,
        createTranslations: (_locale: string) => ({ t, tPlural })
    };
});

vi.mock('../../../src/lib/cn', () => ({
    cn: (...classes: (string | undefined | false | null)[]) => classes.filter(Boolean).join(' ')
}));

vi.mock('../../../src/components/accommodation/DetailCompareButton.module.css', () => ({
    default: new Proxy({} as Record<string, string>, {
        get: (_target, prop) => String(prop)
    })
}));

vi.mock('@repo/icons', () => ({
    CrownIcon: () => <svg data-testid="crown-icon" />,
    FavoriteIcon: () => null,
    UserIcon: () => null,
    ColumnIcon: ({ weight, size }: { weight?: string; size?: number }) => (
        <svg
            data-testid="compare-icon"
            data-weight={weight}
            width={size}
            aria-hidden="true"
        />
    ),
    CheckIcon: ({ weight, size }: { weight?: string; size?: number }) => (
        <svg
            data-testid="check-icon"
            data-weight={weight}
            width={size}
            aria-hidden="true"
        />
    )
}));

// Mock toast store so we can assert addToast calls.
const mockAddToast = vi.fn();
vi.mock('../../../src/store/toast-store', () => ({
    addToast: (...args: unknown[]) => mockAddToast(...args)
}));

// Mock useMyEntitlements (mutable per-test value, hoist-safe) — the network
// leaf consumed by the REAL useCompareGuard. Everything above it (guard +
// compare-store) runs for real, so add/remove reactivity is genuine.
const mockEntitlements = vi.hoisted(() => ({
    value: {
        has: (_key: string) => false,
        limit: (_key: string) => -1,
        plan: null,
        isLoading: false,
        error: null as Error | null
    }
}));

vi.mock('../../../src/hooks/useMyEntitlements', () => ({
    useMyEntitlements: () => mockEntitlements.value
}));

// Session (HOS-2761): a resolved signed-in account by default; `asGuest()` flips it.
const mockAccount = vi.hoisted(() => ({
    value: {
        user: { id: 'user-1' } as { readonly id: string } | null,
        permissions: [] as readonly string[] | null,
        isResolved: true
    }
}));

vi.mock('../../../src/hooks/use-account-permissions', () => ({
    useAccountPermissions: () => mockAccount.value
}));

/** A resolved guest: no session, so no entitlement either. */
function asGuest(): void {
    mockAccount.value = { user: null, permissions: [], isResolved: true };
    asFree();
}

/**
 * What the button tells a screen reader about the comparison: the sr-only
 * sentence inside it (part of the accessible name), without its leading «. ».
 */
function said(button: HTMLElement): string | undefined {
    return button.querySelector('[data-compare-description]')?.textContent?.replace(/^\.\s*/, '');
}

/** Build a fake entitlements return for a plan with a given compare cap. */
function asPlan(maxItems: number): void {
    mockEntitlements.value = {
        has: (key: string) => key === COMPARE_ENTITLEMENT_KEY,
        limit: (key: string) => (key === COMPARE_LIMIT_KEY ? maxItems : -1),
        plan: null,
        isLoading: false,
        error: null
    };
}

/** Build a fake entitlements return for a user without the comparison gate. */
function asFree(): void {
    mockEntitlements.value = {
        has: (_key: string) => false,
        limit: (_key: string) => -1,
        plan: null,
        isLoading: false,
        error: null
    };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildProps(overrides: Partial<DetailCompareButtonProps> = {}): DetailCompareButtonProps {
    return {
        accommodationId: 'acc-uuid-1',
        accommodationName: 'Cabaña del Río',
        locale: 'es',
        ...overrides
    };
}

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------

beforeEach(() => {
    vi.clearAllMocks();
    clearCompare();
    mockAccount.value = { user: { id: 'user-1' }, permissions: [], isResolved: true };
    asPlan(2);
});

afterEach(() => {
    clearCompare();
    vi.restoreAllMocks();
});

it('shows the effective compare cap and updates visible usage after toggling', () => {
    asPlan(8);
    render(<DetailCompareButton {...buildProps()} />);
    const button = screen.getByRole('button');
    expect(said(button)).toBe('Comparás 0 de 8');
    expect(screen.getByText('0/8')).toBeVisible();

    fireEvent.click(button);

    expect(screen.getByText('1/8')).toBeVisible();
    expect(said(button)).toBe('Comparás 1 de 8');
});

// ---------------------------------------------------------------------------
// 1. Render
// ---------------------------------------------------------------------------

describe('DetailCompareButton — render', () => {
    it('renders "Agregar a comparación" when not in the comparison list', () => {
        // Arrange / Act
        render(<DetailCompareButton {...buildProps()} />);

        // Assert
        expect(screen.getByText('Agregar a comparación')).toBeInTheDocument();
        expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByTestId('compare-icon')).toBeInTheDocument();
    });

    it('starts the accessible name with the visible label and appends the accommodation name', () => {
        // Arrange / Act — an aria-label would replace the visible text and trip
        // axe's label-content-name-mismatch rule (WCAG 2.5.3).
        render(<DetailCompareButton {...buildProps()} />);

        // Assert
        const button = screen.getByRole('button');
        expect(button).not.toHaveAttribute('aria-label');
        expect(button).toHaveAccessibleName(
            /^Agregar a comparación\s*,\s*Cabaña del Río\s*\. Comparás 0 de 2$/
        );
    });

    it('switches the accessible name to the "added" label once selected', () => {
        // Arrange
        render(<DetailCompareButton {...buildProps()} />);

        // Act
        fireEvent.click(screen.getByRole('button'));

        // Assert
        expect(screen.getByRole('button')).toHaveAccessibleName(
            /^En comparación\s*,\s*Cabaña del Río\s*\. Comparás 1 de 2$/
        );
    });
});

// ---------------------------------------------------------------------------
// 2. Toggle reactivity (real store)
// ---------------------------------------------------------------------------

describe('DetailCompareButton — toggle reactivity', () => {
    it('adds the accommodation and switches the label to "En comparación" on click', () => {
        // Arrange
        render(<DetailCompareButton {...buildProps()} />);

        // Act
        fireEvent.click(screen.getByRole('button'));

        // Assert
        expect(screen.getByText('En comparación')).toBeInTheDocument();
        expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('check-icon')).toBeInTheDocument();
        expect(mockAddToast).toHaveBeenCalledTimes(1);
        expect(mockAddToast.mock.calls[0]?.[0].type).toBe('success');
    });

    it('removes the accommodation and restores the original label on a second click', () => {
        // Arrange
        render(<DetailCompareButton {...buildProps()} />);
        fireEvent.click(screen.getByRole('button')); // add
        expect(screen.getByText('En comparación')).toBeInTheDocument();

        // Act
        fireEvent.click(screen.getByRole('button')); // remove

        // Assert
        expect(screen.getByText('Agregar a comparación')).toBeInTheDocument();
        expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'false');
        expect(mockAddToast).toHaveBeenCalledTimes(2);
        expect(mockAddToast.mock.calls[1]?.[0].type).toBe('success');
    });
});

// ---------------------------------------------------------------------------
// 3. Guard outcomes
// ---------------------------------------------------------------------------

describe('DetailCompareButton — guard outcomes', () => {
    it.each([
        false,
        true
    ])('removes an existing selection without entitlement (loading: %s)', (loading) => {
        const props = buildProps();
        const { rerender } = render(<DetailCompareButton {...props} />);
        fireEvent.click(screen.getByRole('button'));
        asFree();
        mockEntitlements.value = { ...mockEntitlements.value, isLoading: loading };
        rerender(<DetailCompareButton {...props} />);

        const remove = screen.getByRole('button', { name: /En comparación/, pressed: true });
        fireEvent.click(remove);

        expect(
            screen.getByRole('button', { name: /Agregar a comparación/, pressed: false })
        ).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('shows the catalog plan inside the button, then opens a capacity-aware plans popover', () => {
        // Arrange
        asFree();
        render(
            <DetailCompareButton
                {...buildProps()}
                planName="Explorer Plus"
                planCapacity={7}
            />
        );

        // Act — HOS-2761: no plan pill beside the button; the plan is its chip.
        expect(screen.getByRole('button')).toContainElement(screen.getByText('Explorer Plus'));
        fireEvent.click(screen.getByRole('button'));

        // Assert
        expect(screen.getByText('Agregar a comparación')).toBeInTheDocument();
        expect(screen.getByRole('dialog')).toHaveTextContent('Compare up to 7 with Explorer Plus');
        expect(screen.getByRole('link', { name: 'Ver planes' })).toHaveAttribute(
            'href',
            `/es/${PRICING_PAGE_PATH_BY_AUDIENCE.tourist}/`
        );
        expect(mockAddToast).not.toHaveBeenCalled();
    });

    it('shows a warning toast when the plan is at its per-plan cap', () => {
        // Arrange — a plan with a cap of 0 always denies new adds with "limit".
        asPlan(0);
        render(<DetailCompareButton {...buildProps()} />);

        // Act
        fireEvent.click(screen.getByRole('button'));

        // Assert
        expect(screen.getByText('Agregar a comparación')).toBeInTheDocument();
        const arg = mockAddToast.mock.calls[0]?.[0];
        expect(arg.type).toBe('warning');
        expect(arg.action).toBeUndefined();
    });

    describe('limit toast (HOS-2961)', () => {
        function atCap(cap: number): void {
            asPlan(cap);
            for (let i = 0; i < cap; i += 1) addToCompare(`other-${i}`);
        }

        it('names the bigger plan and offers «Ver planes» to a capped viewer', () => {
            atCap(2);
            render(
                <DetailCompareButton
                    {...buildProps()}
                    upgrades={[{ name: 'VIP', capacity: 5 }]}
                />
            );

            fireEvent.click(screen.getByRole('button'));

            const arg = mockAddToast.mock.calls[0]?.[0];
            expect(arg.type).toBe('warning');
            expect(arg.message).toContain('With VIP up to 5.');
            expect(arg.action).toEqual({
                label: 'Ver planes',
                href: `/es/${PRICING_PAGE_PATH_BY_AUDIENCE.tourist}/`
            });
        });

        it('keeps the plain message with no action when no plan compares more', () => {
            atCap(5);
            render(
                <DetailCompareButton
                    {...buildProps()}
                    upgrades={[{ name: 'VIP', capacity: 5 }]}
                />
            );

            fireEvent.click(screen.getByRole('button'));

            const arg = mockAddToast.mock.calls[0]?.[0];
            expect(arg.message).not.toContain('VIP');
            expect(arg.action).toBeUndefined();
        });
    });

    it.each([
        undefined,
        0,
        -1,
        1.5,
        Infinity
    ])('does not advertise a numeric cap of %s', (planCapacity) => {
        asFree();
        render(
            <DetailCompareButton
                {...buildProps()}
                planName="Explorer Plus"
                planCapacity={planCapacity}
            />
        );
        fireEvent.click(screen.getByRole('button'));
        expect(screen.getByRole('dialog')).toHaveTextContent(
            'accommodations.comparison.gate.upsellMessage'
        );
    });
});

// ---------------------------------------------------------------------------
// 4. Responsive mobile collapse (HOS-85 post-review fix)
// ---------------------------------------------------------------------------
//
// jsdom does not evaluate CSS media queries, so the icon-only mobile collapse
// is verified by reading the CSS Module source directly — the same pattern
// used across the app for Astro components and other CSS Modules (see e.g.
// WhatsAppCTA.test.ts).

describe('DetailCompareButton.module.css — mobile collapse', () => {
    it('declares a max-width: 767px breakpoint', () => {
        expect(cssSrc).toContain('@media (max-width: 767px)');
    });

    it('shrinks the button to a 2.5rem circle matching FavoriteButton standalone', () => {
        const mobileBlock = cssSrc.split('@media (max-width: 767px)')[1];
        expect(mobileBlock).toContain('width: 2.5rem');
    });

    it('visually hides (never display:none) the .label text within the mobile breakpoint', () => {
        // display:none would empty the accessible name now that there is no aria-label.
        const mobileBlock = cssSrc.split('@media (max-width: 767px)')[1];
        expect(mobileBlock).toMatch(/\.label\s*\{[^}]*clip:\s*rect\(0,\s*0,\s*0,\s*0\)/);
        expect(mobileBlock).not.toMatch(/\.label\s*\{[^}]*display:\s*none/);
    });

    it('keeps the circular shape when combined with the sticky-scroll compact header', () => {
        const mobileBlock = cssSrc.split('@media (max-width: 767px)')[1];
        expect(mobileBlock).toMatch(/wave-header--compact[\s\S]*?\.button/);
    });
});

// ---------------------------------------------------------------------------
// 5. The button explains itself (HOS-2761)
// ---------------------------------------------------------------------------

describe('DetailCompareButton — self-explaining chip (HOS-2761)', () => {
    it('renders no plan pill outside the button', () => {
        asFree();
        const { container } = render(
            <DetailCompareButton
                {...buildProps()}
                planName="Explorer Plus"
                planCapacity={7}
            />
        );
        const button = screen.getByRole('button');
        const outside = [...container.querySelectorAll('*')].filter(
            (node) => node !== button && !button.contains(node) && !node.contains(button)
        );
        expect(outside).toHaveLength(0);
    });

    it('invites a guest to sign up, never to a plan, with the free cap from the catalog', () => {
        asGuest();
        render(
            <DetailCompareButton
                {...buildProps()}
                planName="Explorer Plus"
                planCapacity={7}
                freeCapacity={3}
            />
        );
        const button = screen.getByRole('button');
        expect(said(button)).toBe('Sign up free and compare up to 3');
        expect(button).toContainElement(screen.getByText('Gratis'));
        expect(screen.queryByText('Explorer Plus')).not.toBeInTheDocument();

        fireEvent.click(button);

        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveTextContent('Sign up free and compare up to 3');
        expect(dialog).not.toHaveTextContent('Ver planes');
        expect(screen.getByRole('link', { name: 'common.auth.createAccount' })).toBeInTheDocument();
    });

    it('asks a guest to sign in, with no chip, while a free account cannot compare', () => {
        asGuest();
        render(
            <DetailCompareButton
                {...buildProps()}
                planName="Explorer Plus"
                planCapacity={7}
            />
        );
        const button = screen.getByRole('button');
        expect(said(button)).toBe('accommodations.comparison.gate.authMessage');
        expect(button.querySelector('[data-compare-chip]')).toBeNull();
        fireEvent.click(button);
        expect(screen.getByRole('dialog')).toHaveTextContent(
            'accommodations.comparison.gate.authMessage'
        );
    });

    it('tells a capped account its usage and that a catalog plan compares more', () => {
        asPlan(2);
        render(
            <DetailCompareButton
                {...buildProps()}
                upgrades={[{ name: 'Explorer Plus', capacity: 6 }]}
            />
        );
        const button = screen.getByRole('button');
        expect(said(button)).toBe('Comparás 0 de 2 With Explorer Plus up to 6.');
        const chip = button.querySelector('[data-compare-chip]');
        expect(chip).toHaveTextContent('0/2');
        expect(chip?.querySelector('[data-testid="crown-icon"]')).not.toBeNull();
    });

    it('drops the upgrade hint when the viewer already compares as many', () => {
        asPlan(6);
        render(
            <DetailCompareButton
                {...buildProps()}
                upgrades={[{ name: 'Explorer Plus', capacity: 6 }]}
            />
        );
        const button = screen.getByRole('button');
        expect(said(button)).toBe('Comparás 0 de 6');
        expect(button.querySelector('[data-testid="crown-icon"]')).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// 6. Review fixes (HOS-2761, PR #5080)
// ---------------------------------------------------------------------------

describe('DetailCompareButton — unsettled session (HOS-2761 review)', () => {
    it('never invites a signed-in visitor to sign up when /auth/me failed', () => {
        // A failed fetch leaves user null with permissions [] but NOT resolved.
        mockAccount.value = { user: null, permissions: [], isResolved: false };
        asFree();
        render(
            <DetailCompareButton
                {...buildProps()}
                planName="Explorer Plus"
                freeCapacity={3}
            />
        );
        const button = screen.getByRole('button');

        expect(said(button)).toBeUndefined();
        expect(screen.queryByText('Gratis')).not.toBeInTheDocument();
        fireEvent.click(button);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(button).not.toHaveAttribute('aria-expanded');
    });

    it('ignores a gated tap before the session settles, and opens nothing later', () => {
        mockAccount.value = { user: null, permissions: null, isResolved: false };
        asFree();
        const { rerender } = render(
            <DetailCompareButton
                {...buildProps()}
                planName="Explorer Plus"
                planCapacity={7}
            />
        );
        const button = screen.getByRole('button');
        fireEvent.click(button);
        expect(button).not.toHaveAttribute('aria-expanded', 'true');

        mockAccount.value = { user: { id: 'user-1' }, permissions: [], isResolved: true };
        rerender(
            <DetailCompareButton
                {...buildProps()}
                planName="Explorer Plus"
                planCapacity={7}
            />
        );

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(button).toHaveAttribute('aria-expanded', 'false');
    });
});

describe('DetailCompareButton — upgrade chosen against the viewer cap (HOS-2761 review)', () => {
    const upgrades = [
        { name: 'Plus', capacity: 5 },
        { name: 'VIP', capacity: 10 }
    ] as const;

    it.each([
        [2, 'Comparás 0 de 2 With Plus up to 5.'],
        [5, 'Comparás 0 de 5 With VIP up to 10.'],
        [10, 'Comparás 0 de 10']
    ])('a viewer who compares %i hears the next plan up', (cap, expected) => {
        asPlan(cap);
        render(
            <DetailCompareButton
                {...buildProps()}
                upgrades={upgrades}
            />
        );
        expect(said(screen.getByRole('button'))).toBe(expected);
    });

    it('says an unlimited upgrade in words, never the sentinel number', () => {
        asPlan(5);
        render(
            <DetailCompareButton
                {...buildProps()}
                upgrades={[{ name: 'VIP', capacity: 'unlimited' }]}
            />
        );
        const button = screen.getByRole('button');
        expect(said(button)).toBe('Comparás 0 de 5 With VIP unlimited.');
        expect(button).not.toHaveTextContent('2147483647');
    });

    it('shows no usage numbers for a viewer whose own cap is unlimited', () => {
        asPlan(2147483647);
        render(<DetailCompareButton {...buildProps()} />);
        const button = screen.getByRole('button');
        expect(button).not.toHaveTextContent('2147483647');
        expect(button.querySelector('[data-compare-chip]')).toBeNull();
    });

    it('invites a guest to an unlimited free account without a number', () => {
        asGuest();
        render(
            <DetailCompareButton
                {...buildProps()}
                freeCapacity="unlimited"
            />
        );
        const button = screen.getByRole('button');
        expect(said(button)).toBe('Sign up free and compare unlimited');
        expect(button).toContainElement(screen.getByText('Gratis'));
    });
});

describe('DetailCompareButton — screen readers (HOS-2761 review)', () => {
    it('puts the usage in the accessible name, not in aria-description', () => {
        asPlan(4);
        render(<DetailCompareButton {...buildProps()} />);
        const button = screen.getByRole('button');

        expect(button).not.toHaveAttribute('aria-description');
        expect(button).toHaveAccessibleName(/Comparás 0 de 4/);
        expect(button.querySelector('[data-compare-description]')).toHaveClass('sr-only');
    });
});
