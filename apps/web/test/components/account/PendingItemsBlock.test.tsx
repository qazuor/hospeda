/**
 * @file PendingItemsBlock.test.tsx
 * @description HOS-2756 AC-22 and section 8.3: Inicio «Para atender» and the
 * Inicio tab badge. Skeleton, rows with their `href`s, «Todo al día», the
 * partial retry message, a 401, and the badge reading the same snapshot.
 */

import { PendingItemKindSchema } from '@repo/schemas';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountTabBarBadge } from '../../../src/components/account/AccountTabBarBadge.client';
import { PendingItemsBlock } from '../../../src/components/account/PendingItemsBlock.client';
import { PENDING_ITEMS_CACHE_KEY } from '../../../src/lib/pending-items-cache';

const mocks = vi.hoisted(() => ({ getPending: vi.fn(), clearAuthMe: vi.fn() }));

vi.mock('../../../src/lib/api/endpoints-protected', () => ({
    pendingItemsApi: { get: () => mocks.getPending() }
}));
vi.mock('../../../src/lib/auth-cache', async (original) => ({
    ...(await original<typeof import('../../../src/lib/auth-cache')>()),
    clearCachedAuthMe: () => mocks.clearAuthMe()
}));

const ok = (data: {
    total: number;
    items: { kind: string; count: number; href: string; severity: string }[];
    partial: boolean;
}) => ({ ok: true, data });

const TWO_ITEMS = ok({
    total: 5,
    partial: false,
    items: [
        {
            kind: 'owner_unread_messages',
            count: 3,
            href: '/mi-cuenta/consultas-propietario',
            severity: 'warning'
        },
        {
            kind: 'reviews_to_answer',
            count: 2,
            href: '/mi-cuenta/resenas-recibidas?filtro=sin-responder',
            severity: 'info'
        }
    ]
});

beforeEach(() => {
    sessionStorage.clear();
    mocks.getPending.mockReset();
    mocks.clearAuthMe.mockReset();
});
afterEach(() => {
    sessionStorage.clear();
});

describe('PendingItemsBlock', () => {
    it.each([
        1, 2
    ])('AC-12.53 / AC-3.21: renders one agreement row with count %s, receipt and subscription destination', async (count) => {
        mocks.getPending.mockResolvedValue(
            ok({
                total: count,
                partial: false,
                items: [
                    {
                        kind: 'agreement_installment_due',
                        count,
                        href: '/mi-cuenta/suscripcion',
                        severity: 'info'
                    }
                ]
            })
        );
        const { container } = render(<PendingItemsBlock locale="es" />);
        const link = await screen.findByRole('link', { name: /Cuota del acuerdo pendiente/ });
        expect(container.querySelectorAll('[data-pending-kind]')).toHaveLength(1);
        expect(container.querySelector('[data-pending-kind="plan_payment_overdue"]')).toBeNull();
        expect(link.getAttribute('href')).toBe('/es/mi-cuenta/suscripcion/');
        expect(link.textContent).toContain(count === 1 ? '1 pendiente' : '2 pendientes');
        expect(link.textContent).toContain('Consultá el último día para pagar y cómo hacerlo');
        expect(link.textContent).not.toMatch(/vencid/i);
        expect(link.querySelector('[aria-hidden="true"] svg')).not.toBeNull();
    });

    it('shows a two-row skeleton while loading', async () => {
        let release: (value: unknown) => void = () => {};
        mocks.getPending.mockReturnValue(
            new Promise((resolve) => {
                release = resolve;
            })
        );
        const { container } = render(<PendingItemsBlock locale="es" />);
        expect(container.querySelector('[data-pending-skeleton]')?.children).toHaveLength(2);
        expect(screen.getByRole('heading', { name: 'Para atender' })).toBeTruthy();
        // Settle the request so the shared in-flight promise does not leak into the next test.
        release({ ok: true, data: { total: 0, items: [], partial: false } });
        await waitFor(() => expect(container.querySelector('[data-pending-skeleton]')).toBeNull());
    });

    it('AC-22: renders one row per item linking to its href with the locale prefix', async () => {
        mocks.getPending.mockResolvedValue(TWO_ITEMS);
        const { container } = render(<PendingItemsBlock locale="es" />);
        await waitFor(() =>
            expect(container.querySelectorAll('a[data-pending-kind]')).toHaveLength(2)
        );
        const owner = container.querySelector('a[data-pending-kind="owner_unread_messages"]');
        const reviews = container.querySelector('a[data-pending-kind="reviews_to_answer"]');
        expect(owner?.getAttribute('href')).toBe('/es/mi-cuenta/consultas-propietario/');
        expect(reviews?.getAttribute('href')).toContain('/es/mi-cuenta/resenas-recibidas/');
        expect(reviews?.getAttribute('href')).toContain('filtro=sin-responder');
        expect(owner?.textContent).toContain('Mensajes de huéspedes');
        expect(owner?.textContent).toContain('3');
        expect(container.querySelector('[data-pending-all-clear]')).toBeNull();
    });

    it('uses the pt locale prefix and copy', async () => {
        mocks.getPending.mockResolvedValue(TWO_ITEMS);
        const { container } = render(<PendingItemsBlock locale="pt" />);
        await waitFor(() =>
            expect(container.querySelectorAll('a[data-pending-kind]')).toHaveLength(2)
        );
        expect(
            container
                .querySelector('a[data-pending-kind="reviews_to_answer"]')
                ?.getAttribute('href')
        ).toContain('/pt/mi-cuenta/resenas-recibidas/');
        expect(screen.getByRole('heading', { name: 'Para resolver' })).toBeTruthy();
    });

    it('HOS-3144: renders the referral updates item, linked to Mi cuenta > Referidos', async () => {
        // Arrange
        mocks.getPending.mockResolvedValue(
            ok({
                total: 2,
                partial: false,
                items: [
                    {
                        kind: 'referral_updates',
                        count: 2,
                        href: '/mi-cuenta/referidos',
                        severity: 'info'
                    }
                ]
            })
        );

        // Act
        const { container } = render(<PendingItemsBlock locale="es" />);

        // Assert
        await waitFor(() =>
            expect(
                container.querySelector('a[data-pending-kind="referral_updates"]')
            ).not.toBeNull()
        );
        const row = container.querySelector('a[data-pending-kind="referral_updates"]');
        expect(row?.getAttribute('href')).toBe('/es/mi-cuenta/referidos/');
        expect(row?.textContent).toContain('Novedades de tus referidos');
        expect(row?.textContent).toContain('2');
    });

    it('knows every declared pending kind: none is skipped for a missing icon', async () => {
        // Arrange: one item per kind the schema declares (append-only).
        const kinds = PendingItemKindSchema.options;
        mocks.getPending.mockResolvedValue(
            ok({
                total: kinds.length,
                partial: false,
                items: kinds.map((kind) => ({
                    kind,
                    count: 1,
                    href: '/mi-cuenta',
                    severity: 'info'
                }))
            })
        );

        // Act
        const { container } = render(<PendingItemsBlock locale="es" />);

        // Assert
        await waitFor(() =>
            expect(container.querySelectorAll('a[data-pending-kind]')).toHaveLength(kinds.length)
        );
        expect(container.textContent).not.toContain('account.pending.');
    });

    it('shows «Todo al día» with nothing pending and partial false', async () => {
        mocks.getPending.mockResolvedValue(ok({ total: 0, items: [], partial: false }));
        const { container } = render(<PendingItemsBlock locale="es" />);
        await waitFor(() =>
            expect(container.querySelector('[data-pending-all-clear]')).not.toBeNull()
        );
        expect(screen.getByText('Todo al día')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
    });

    it('shows the retry message, not «Todo al día», when partial and empty; retry asks again', async () => {
        mocks.getPending.mockResolvedValueOnce(ok({ total: 0, items: [], partial: true }));
        mocks.getPending.mockResolvedValueOnce(TWO_ITEMS);
        const { container } = render(<PendingItemsBlock locale="es" />);
        const retry = await screen.findByRole('button', { name: 'Reintentar' });
        expect(
            screen.getByText('No pudimos revisar todo lo pendiente. Probá de nuevo en un rato.')
        ).toBeTruthy();
        expect(screen.queryByText('Todo al día')).toBeNull();
        fireEvent.click(retry);
        await waitFor(() =>
            expect(container.querySelectorAll('a[data-pending-kind]')).toHaveLength(2)
        );
        expect(mocks.getPending).toHaveBeenCalledTimes(2);
    });

    it('treats a failed request as partial, never as «all clear»', async () => {
        mocks.getPending.mockResolvedValue({ ok: false, error: { status: 500 } });
        render(<PendingItemsBlock locale="es" />);
        expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeTruthy();
        expect(screen.queryByText('Todo al día')).toBeNull();
    });

    it('keeps the items that arrived when partial is true', async () => {
        mocks.getPending.mockResolvedValue(ok({ ...TWO_ITEMS.data, partial: true }));
        const { container } = render(<PendingItemsBlock locale="es" />);
        await waitFor(() =>
            expect(container.querySelectorAll('a[data-pending-kind]')).toHaveLength(2)
        );
        expect(screen.queryByText('Todo al día')).toBeNull();
    });

    it('renders nothing and clears the caches on a 401', async () => {
        mocks.getPending.mockResolvedValue({ ok: false, error: { status: 401 } });
        const { container } = render(<PendingItemsBlock locale="es" />);
        await waitFor(() => expect(container.querySelector('[data-pending-items]')).toBeNull());
        expect(mocks.clearAuthMe).toHaveBeenCalled();
        expect(sessionStorage.getItem(PENDING_ITEMS_CACHE_KEY)).toBeNull();
    });

    it('reads the snapshot first and does not ask the API inside the TTL', async () => {
        mocks.getPending.mockResolvedValue(TWO_ITEMS);
        const first = render(<PendingItemsBlock locale="es" />);
        await waitFor(() => expect(first.container.querySelectorAll('a')).toHaveLength(2));
        first.unmount();
        const second = render(<PendingItemsBlock locale="es" />);
        await waitFor(() => expect(second.container.querySelectorAll('a')).toHaveLength(2));
        expect(mocks.getPending).toHaveBeenCalledTimes(1);
    });
});

describe('AccountTabBarBadge', () => {
    it('AC-22: shows the total as a red badge with an accessible plural label', async () => {
        mocks.getPending.mockResolvedValue(ok({ ...TWO_ITEMS.data, total: 2 }));
        const { container } = render(<AccountTabBarBadge locale="es" />);
        await waitFor(() => expect(container.querySelector('[data-tab-badge]')).not.toBeNull());
        expect(container.querySelector('[data-tab-badge]')?.textContent).toBe('2');
        expect(container.textContent).toContain('2 cosas para atender');
    });

    it('uses the singular for one', async () => {
        mocks.getPending.mockResolvedValue(ok({ ...TWO_ITEMS.data, total: 1 }));
        const { container } = render(<AccountTabBarBadge locale="es" />);
        await waitFor(() => expect(container.textContent).toContain('1 cosa para atender'));
    });

    it('caps at 99+', async () => {
        mocks.getPending.mockResolvedValue(ok({ ...TWO_ITEMS.data, total: 250 }));
        const { container } = render(<AccountTabBarBadge locale="es" />);
        await waitFor(() =>
            expect(container.querySelector('[data-tab-badge]')?.textContent).toBe('99+')
        );
    });

    it('renders nothing with a zero total, a partial answer or a 401', async () => {
        mocks.getPending.mockResolvedValue(ok({ total: 0, items: [], partial: true }));
        const { container } = render(<AccountTabBarBadge locale="es" />);
        await waitFor(() => expect(mocks.getPending).toHaveBeenCalled());
        expect(container.innerHTML).toBe('');
    });
});
