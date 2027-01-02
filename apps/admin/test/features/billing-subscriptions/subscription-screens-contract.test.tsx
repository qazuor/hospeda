/**
 * What the operator reads when the API breaks the contract (HOS-4318, AC-F5-2.1).
 *
 * The real screens with their real hooks and texts: only `fetch`, the session and the router
 * are replaced.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SubscriptionDetailScreen } from '@/features/billing-subscriptions/components/SubscriptionDetailScreen';
import { SubscriptionsListScreen } from '@/features/billing-subscriptions/components/SubscriptionsListScreen';

vi.unmock('@/hooks/use-translations');
vi.mock('@tanstack/react-router', () => ({ Link: () => null }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => ['billing.subscription.inspect']
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));

const MESSAGE = 'La respuesta del servidor no tiene el formato esperado.';
const SECRET = 'marked-secret';
const pagination = { page: 1, pageSize: 20, total: 1, totalPages: 1 };
const fetchMock = vi.fn();

const SCREENS = [
    {
        name: 'list',
        screen: (
            <SubscriptionsListScreen
                filters={{ page: 1, pageSize: 20 }}
                search=""
                onSearchChange={vi.fn()}
                onFiltersChange={vi.fn()}
            />
        ),
        data: { items: [{ id: SECRET, status: SECRET }], pagination },
        // F1.59 (HOS-3946): the billing tables use the shared error state, so
        // the generic message is the shared one, not the screen's own.
        generic: 'No pudimos cargar la lista.'
    },
    {
        name: 'detail',
        screen: <SubscriptionDetailScreen subscriptionId="11111111-1111-4111-8111-111111111111" />,
        data: { id: SECRET, status: SECRET },
        generic: 'No se pudo cargar el detalle de la suscripción.'
    }
] as const;

/** Shows a screen while the API answers `body`. */
function show(element: ReactNode, body: unknown, status = 200): void {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
    render(<QueryClientProvider client={new QueryClient()}>{element}</QueryClientProvider>);
}

describe.each(SCREENS)('subscription $name with an answer the panel cannot read', (scene) => {
    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('VITE_API_URL', 'http://api.test');
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it('should say that the format is not the expected one, without its values, and retry', async () => {
        show(scene.screen, { success: true, data: scene.data });
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(MESSAGE);
        expect(document.body).not.toHaveTextContent(SECRET);

        const before = fetchMock.mock.calls.length;
        fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
        await waitFor(() => expect(fetchMock.mock.calls.length).toBe(before + 1));
    });

    it('should keep the generic message for any other failure', async () => {
        show(scene.screen, { success: false, error: { message: SECRET } }, 500);
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(scene.generic);
        expect(alert).not.toHaveTextContent(MESSAGE);
    });
});

const validDetail = {
    id: '11111111-1111-4111-8111-111111111111',
    status: 'ACTIVE',
    class: 'PRINCIPAL',
    vertical: 'accommodation',
    owner: null,
    plan: null,
    cycle: 'monthly',
    paymentMethod: 'CARD',
    nextChargeAt: '2027-01-01T12:00:00Z',
    nextAmountMinor: 800000,
    promos: [{ code: 'BIENVENIDA', effect: 'PERCENTAGE', amountMinor: 20, chargesLeft: 2 }],
    lastCharge: { at: '2026-12-01T12:00:00Z', amountMinor: null, source: 'PROVIDER' },
    createdAt: '2026-01-01T12:00:00Z',
    serviceEndsAt: null,
    planVersion: null,
    price: { amountMinor: 1000000, currency: 'ARS', cycle: 'monthly' },
    succeedsId: null,
    succeededById: null,
    pause: null,
    courtesy: null
};

describe('subscription charge details over HTTP', () => {
    beforeEach(() => {
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('VITE_API_URL', 'http://api.test');
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it('shows price, promo balance, and both charges from the validated response', async () => {
        show(<SubscriptionDetailScreen subscriptionId={validDetail.id} />, {
            success: true,
            data: validDetail
        });
        expect(await screen.findByRole('heading', { name: 'Qué paga' })).toBeInTheDocument();
        expect(screen.getByText(/BIENVENIDA: 20% menos.*2 cobros/)).toBeInTheDocument();
        expect(screen.getByText(/^\$\s*10\.000,00$/)).toBeInTheDocument();
        expect(screen.getByText(/8\.000,00.*01\/01\/2027/)).toBeInTheDocument();
        expect(screen.getByText(/Sin datos.*01\/12\/2026/)).toBeInTheDocument();
    });

    it('ignores a stale next charge for subscriptions that do not pay', async () => {
        show(<SubscriptionDetailScreen subscriptionId={validDetail.id} />, {
            success: true,
            data: { ...validDetail, status: 'CANCELLED' }
        });
        expect(await screen.findByText('No se cobra')).toBeInTheDocument();
        expect(screen.queryByText(/01\/01\/2027/)).not.toBeInTheDocument();
    });

    it.each([
        { promos: undefined },
        { lastCharge: { ...validDetail.lastCharge, at: 'invalid' } }
    ])('rejects malformed money fields: %j', async (invalid) => {
        show(<SubscriptionDetailScreen subscriptionId={validDetail.id} />, {
            success: true,
            data: { ...validDetail, ...invalid }
        });
        expect(await screen.findByRole('alert')).toHaveTextContent(MESSAGE);
        expect(screen.queryByRole('heading', { name: 'Qué paga' })).not.toBeInTheDocument();
    });
});

describe('subscription detail owner and plan', () => {
    beforeEach(() => {
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('VITE_API_URL', 'http://api.test');
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    const ownerId = '22222222-2222-4222-8222-222222222222';

    it.each([
        [{ id: ownerId, displayName: null, deleted: true }, 'Cuenta borrada', 2],
        [{ id: ownerId, email: 'a@x.test', displayName: '', deleted: false }, 'a@x.test', 2],
        [null, 'Sin dueño', 2]
    ])('says who owns it: %j', async (owner, shown, times) => {
        show(<SubscriptionDetailScreen subscriptionId={validDetail.id} />, {
            success: true,
            data: { ...validDetail, owner }
        });
        expect(await screen.findAllByText(shown)).toHaveLength(times);
        expect(screen.getByText('Sin plan')).toBeInTheDocument();
    });
});
