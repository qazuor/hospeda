import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreedPlanCard } from '../../../../src/components/account/agreements/AgreedPlanCard.client';
import {
    agreementPayer,
    agreementEntry as baseEntry,
    openInstallment
} from '../../../lib/billing/agreed-plan-fixture';

const agreementEntry = (overrides: Parameters<typeof baseEntry>[0] = {}) =>
    baseEntry({ canRespond: true, responseState: 'READY', ...overrides });

const mocks = vi.hoisted(() => ({
    mine: vi.fn(),
    authorize: vi.fn(),
    refresh: vi.fn(),
    cancellationPreview: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({ agreementsApi: mocks }));
vi.mock('@/lib/api/endpoints-protected', () => ({ billingSubscriptionApi: mocks }));
vi.mock('@/lib/billing/use-remembered-payer-email', () => ({
    useRememberedPayerEmail: () => ({ rememberedEmail: null })
}));
vi.mock('@/lib/billing/refresh-subscription-card', () => ({
    scheduleSubscriptionRefresh: mocks.refresh
}));
beforeEach(() => vi.resetAllMocks());
describe('AgreedPlanCard', () => {
    it('refreshes SSR state when returning from provider through the back-forward cache', () => {
        render(
            <AgreedPlanCard
                initialEntries={[agreementEntry()]}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        const event = new Event('pageshow');
        Object.defineProperty(event, 'persisted', { value: true });
        window.dispatchEvent(event);
        expect(mocks.refresh).toHaveBeenCalledWith({ delayMs: 0 });
    });

    it('shows how to pay only while the manual offer is not blocked', () => {
        const entry = agreementEntry({
            openInstallment: { ...openInstallment, first: true },
            howToPay: 'CBU de prueba'
        });
        entry.version.paymentMethod = 'MANUAL';
        const card = (value: typeof entry) => (
            <AgreedPlanCard
                initialEntries={[value]}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        const view = render(card({ ...entry, responseState: 'READY' }));
        fireEvent.click(screen.getByRole('button', { name: 'Aceptar propuesta' }));
        expect(screen.getByText('CBU de prueba')).toBeInTheDocument();
        expect(screen.queryByText(/no hay días de gracia/)).not.toBeInTheDocument();
        view.unmount();

        render(card({ ...entry, responseState: 'WAITING_FOR_TITLES' }));
        expect(screen.queryByText('CBU de prueba')).not.toBeInTheDocument();
        expect(screen.getByText(/no hay días de gracia/)).toBeInTheDocument();
    });

    it('offers no authorization once a card offer expired', () => {
        render(
            <AgreedPlanCard
                initialEntries={[agreementEntry({ responseState: 'EXPIRED' })]}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );

        expect(screen.queryByRole('button', { name: 'Autorizar' })).not.toBeInTheDocument();
        expect(screen.getByText(/Terminó el plazo para activar/)).toBeInTheDocument();
    });

    it('keeps each action bound to its own agreement and payer', async () => {
        const payer = agreementPayer('ACTIVE');
        const old = agreementEntry({ status: 'ACTIVE', payer, authorize: null });
        const next = agreementEntry({
            agreementId: '44444444-4444-4444-8444-444444444444',
            tradeName: 'New agreement'
        });
        next.version.versionId = '55555555-5555-4555-8555-555555555555';
        mocks.authorize.mockResolvedValue({
            ok: false,
            error: { status: 503, reason: 'PROVIDER_UNAVAILABLE' }
        });
        mocks.cancellationPreview.mockResolvedValue({
            ok: true,
            data: {
                subscriptionId: payer.subscriptionId,
                vertical: 'accommodation',
                paymentMethod: 'CARD',
                origin: 'ACTIVE',
                serviceEndsAt: '2027-01-02T01:00:00Z',
                addons: []
            }
        });
        render(
            <AgreedPlanCard
                initialEntries={[old, next]}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        const cards = screen.getAllByRole('article');
        fireEvent.click(within(cards[1]).getByRole('button', { name: 'Aceptar propuesta' }));
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        await waitFor(() =>
            expect(mocks.authorize).toHaveBeenCalledWith({
                agreementId: next.agreementId,
                versionId: next.version.versionId,
                payerEmail: 'owner@mail.test'
            })
        );
        fireEvent.click(screen.getByRole('button', { name: 'Volver a la propuesta' }));
        fireEvent.click(within(cards[0]).getByRole('button', { name: 'Cancelar acuerdo' }));
        await screen.findByTestId('self-cancel-end');
        expect(mocks.cancellationPreview).toHaveBeenCalledWith({
            subscriptionId: payer.subscriptionId
        });
    });
    it('AC-3.20 renders nothing for an account without agreements', () => {
        const { container } = render(
            <AgreedPlanCard
                initialEntries={[]}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        expect(container.innerHTML).toBe('');
        expect(mocks.mine).not.toHaveBeenCalled();
    });
    it('offers a neutral retry after failed SSR, shows loading, and refreshes all SSR state on recovery', async () => {
        let finish: (value: unknown) => void = () => {};
        mocks.mine.mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        render(
            <AgreedPlanCard
                initialEntries={null}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByRole('article')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Volver a consultar/ }));
        expect(
            (screen.getByRole('button', { name: /Estamos consultando/ }) as HTMLButtonElement)
                .disabled
        ).toBe(true);
        finish({ ok: true, data: { agreements: [agreementEntry()] } });
        await waitFor(() => expect(screen.getByRole('article')).toBeTruthy());
        expect(mocks.refresh).toHaveBeenCalledWith({ delayMs: 0 });
    });
    it('refreshes SSR state when the retry finds no agreement, to bring the empty state back', async () => {
        mocks.mine.mockResolvedValue({ ok: true, data: { agreements: [] } });
        render(
            <AgreedPlanCard
                initialEntries={null}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        fireEvent.click(screen.getByRole('button'));
        await waitFor(() => expect(mocks.refresh).toHaveBeenCalledWith({ delayMs: 0 }));
    });
    it('a repeated read failure remains retryable without an alarming error card', async () => {
        mocks.mine.mockResolvedValue({ ok: false, error: { status: 503 } });
        render(
            <AgreedPlanCard
                initialEntries={null}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        fireEvent.click(screen.getByRole('button'));
        await waitFor(() =>
            expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false)
        );
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByRole('article')).toBeNull();
    });
    it('AC-3.1/3.14 mounts terms and authorization only inside the agreement card', () => {
        render(
            <AgreedPlanCard
                initialEntries={[agreementEntry()]}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        const card = within(screen.getByRole('article'));
        expect(card.getByText(/Estadía especial/)).toBeTruthy();
        expect(card.getByText('Más fotos × 2')).toBeTruthy();
        expect(card.getByRole('button', { name: 'Aceptar propuesta' })).toBeTruthy();
        expect(card.queryByRole('button', { name: /Cancelar/ })).toBeNull();
    });
    it('AC-3.11 renders two distinct cards and blocks the next until the old end date', () => {
        const old = agreementEntry({
            status: 'ACTIVE',
            payer: { ...agreementPayer('CANCEL_SCHEDULED'), serviceEndsAt: '2027-01-02T01:00:00Z' },
            authorize: null
        });
        const next = agreementEntry({
            agreementId: '44444444-4444-4444-8444-444444444444',
            tradeName: 'New agreement',
            authorize: {
                allowed: false,
                reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
                availableAfter: '2027-01-02T01:00:00Z'
            }
        });
        render(
            <AgreedPlanCard
                initialEntries={[old, next]}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        const cards = screen.getAllByRole('article');
        expect(cards).toHaveLength(2);
        expect(
            within(cards[1]).getAllByText(
                'Tu acuerdo anterior todavía está vigente. Cuando termine, vas a poder autorizar este.'
            )
        ).toHaveLength(1);
        expect(within(cards[0]).queryByRole('button', { name: 'Autorizar' })).toBeNull();
        expect(within(cards[0]).getByText(/1 de enero de 2027/)).toBeTruthy();
        expect(
            within(cards[1]).getByText('Disponible después del 1 de enero de 2027')
        ).toBeTruthy();
        expect(
            (
                within(cards[1]).getByRole('button', {
                    name: 'Aceptar propuesta'
                }) as HTMLButtonElement
            ).disabled
        ).toBe(true);
    });
    it.each([
        [
            'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
            'Ya tenés una suscripción vigente para uno de los servicios incluidos. Contactá a Hospeda.'
        ],
        [
            'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
            'Uno de los servicios incluidos ya tiene acceso permanente. Contactá a Hospeda.'
        ]
    ] as const)('H1 shows the %s blocking reason exactly once in the full card', (reason, message) => {
        render(
            <AgreedPlanCard
                initialEntries={[
                    agreementEntry({
                        authorize: { allowed: false, reason, blockingVerticals: ['accommodation'] }
                    })
                ]}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        expect(screen.getAllByText(message)).toHaveLength(1);
        expect(
            (screen.getByRole('button', { name: 'Aceptar propuesta' }) as HTMLButtonElement)
                .disabled
        ).toBe(true);
    });
    it('AC-12.14 mounts manual payment instructions and no authorization', () => {
        const entry = agreementEntry({ openInstallment });
        entry.version.paymentMethod = 'MANUAL';
        render(
            <AgreedPlanCard
                initialEntries={[entry]}
                locale="es"
                accountEmail="owner@mail.test"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Aceptar propuesta' }));
        expect(screen.getByText('Cómo pagar')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Autorizar' })).toBeNull();
    });
    it('offers no mutation when acting inside a client account', () => {
        render(
            <AgreedPlanCard
                initialEntries={[agreementEntry()]}
                locale="es"
                accountEmail="owner@mail.test"
                readOnly
            />
        );
        expect(screen.queryByRole('button', { name: 'Autorizar' })).toBeNull();
    });
});
