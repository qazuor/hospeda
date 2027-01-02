import { VerticalEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementDetailScreen } from '@/features/billing-agreements/components/detail/AgreementDetailScreen';
import { ApiError } from '@/lib/errors';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const query = vi.hoisted(() => vi.fn());
const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
vi.mock('@/features/billing-agreements/hooks/useAgreements', () => ({
    useAgreement: query,
    agreementKeys: { all: ['agreements'] }
}));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    Link: ({
        to,
        params = {},
        search,
        children
    }: {
        to: string;
        params?: Record<string, string>;
        search?: Record<string, string>;
        children: ReactNode;
    }) => (
        <a
            href={
                Object.entries(params).reduce(
                    (path, [key, value]) => path.replace(`$${key}`, value),
                    to
                ) + (search ? `?${new URLSearchParams(search)}` : '')
            }
        >
            {children}
        </a>
    )
}));
const page = (client = new QueryClient()) => (
    <QueryClientProvider client={client}>
        <AgreementDetailScreen agreementId="agreement" />
    </QueryClientProvider>
);
const show = () => render(page());
beforeEach(() =>
    query.mockReturnValue({ data: agreementDetail(), isPending: false, isError: false })
);

const INSTALLMENT = {
    manualPaymentId: '77777777-7777-4777-8777-777777777777',
    amountMinor: 1_234_567,
    periodStart: '2027-01-01T03:00:00.000Z',
    dueAt: '2027-01-01T03:00:00.000Z',
    lastPayableDay: '2027-01-10',
    first: true
};

describe('AgreementDetailScreen', () => {
    it('shows no response section while there is nothing to show', () => {
        query.mockReturnValue({ data: agreementDetail() });
        show();
        expect(screen.queryByRole('heading', { name: 'Respuestas del cliente' })).toBeNull();
    });
    it('tells what blocks an existing offer without inviting to offer it again', () => {
        const detail = agreementDetail();
        detail.responseHistory.warnings = [
            {
                reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
                serviceEndsAt: null,
                row: {
                    id: detail.agreementId,
                    kind: 'PERMANENT_GRANT',
                    vertical: VerticalEnum.PARTNER,
                    status: 'ACTIVE',
                    paymentMethod: null
                }
            }
        ];
        query.mockReturnValue({ data: detail });
        show();
        expect(screen.getByText(/mientras tenga estos servicios/)).toBeVisible();
        expect(screen.queryByText(/Podés ofrecerle el acuerdo/)).toBeNull();
    });
    it('wires version response history and renders messages as escaped multiline text', () => {
        const detail = agreementDetail();
        const versionId = detail.versions[0]?.versionId ?? '';
        const original = detail.versions[0];
        if (!original) throw new Error('Missing version fixture');
        detail.versions.unshift({
            ...original,
            versionId: 'new-version',
            versionNumber: 2,
            status: 'WITHDRAWN'
        });
        detail.responseHistory = {
            states: [
                {
                    versionId: 'new-version',
                    interestedAt: null,
                    waitingForTitles: false,
                    responseExpiresAt: '2027-02-01T12:00:00.000Z'
                },
                {
                    versionId,
                    interestedAt: '2027-01-01T12:00:00.000Z',
                    waitingForTitles: true,
                    responseExpiresAt: null
                }
            ],
            adjustments: [
                {
                    id: 'message',
                    versionId,
                    message: '<script>alert(1)</script>\nPlease adjust',
                    createdAt: '2027-01-01T13:00:00.000Z'
                },
                {
                    id: 'second-message',
                    versionId: 'new-version',
                    message: 'Second version request',
                    createdAt: '2027-01-02T13:00:00.000Z'
                }
            ],
            warnings: [],
            problems: [],
            hasMore: false
        };
        query.mockReturnValue({ data: detail });
        const { container } = show();
        expect(screen.getByRole('heading', { name: 'Respuestas del cliente' })).toBeVisible();
        expect(screen.getByText(/Esto no cancela sus planes actuales/)).toBeVisible();
        expect(screen.getByText(/En espera de que se resuelvan/)).toBeVisible();
        expect(screen.getByText(/<script>alert/)).toHaveClass('whitespace-pre-wrap');
        expect(container.querySelector('script')).toBeNull();
        const second = screen.getByRole('heading', { name: 'Versión 2' }).parentElement;
        if (!second) throw new Error('Missing version section');
        expect(within(second).queryByText(/expresó interés/)).toBeNull();
        expect(within(second).queryByText(/Please adjust/)).toBeNull();
        expect(within(second).queryByText(/Puede responder hasta/)).toBeNull();
    });
    const staleState = (detail: ReturnType<typeof agreementDetail>) => ({
        versionId: detail.versions[0]?.versionId ?? '',
        interestedAt: null,
        waitingForTitles: true,
        responseExpiresAt: '2027-02-01T12:00:00.000Z'
    });
    it('shows the deadline and the wait while the version is still offered', () => {
        const detail = agreementDetail();
        detail.responseHistory.states = [staleState(detail)];
        query.mockReturnValue({ data: detail });
        show();
        expect(screen.getByText(/En espera de que se resuelvan/)).toBeVisible();
        expect(screen.getByText(/Puede responder hasta/)).toBeVisible();
    });
    it.each([
        'ACTIVE',
        'SUPERSEDED',
        'WITHDRAWN',
        'ENDED',
        'FAILED'
    ] as const)('keeps only the facts of a %s version', (status) => {
        const detail = agreementDetail();
        const version = detail.versions[0];
        if (!version) throw new Error('Missing version fixture');
        version.status = status;
        detail.responseHistory.states = [staleState(detail)];
        query.mockReturnValue({ data: detail });
        const view = show();
        expect(screen.queryByRole('heading', { name: 'Respuestas del cliente' })).toBeNull();
        view.unmount();
        detail.responseHistory.states = [
            { ...staleState(detail), interestedAt: '2027-01-01T12:00:00.000Z' }
        ];
        show();
        expect(screen.getByText(/expresó interés/)).toBeVisible();
        expect(screen.queryByText(/En espera de que se resuelvan/)).toBeNull();
        expect(screen.queryByText(/Puede responder hasta/)).toBeNull();
    });
    it('gives the reason of a refused term instead of a mute wait, never its code', () => {
        const detail = agreementDetail();
        detail.responseHistory.states = [{ ...staleState(detail), responseExpiresAt: null }];
        detail.responseHistory.problems = [
            { code: 'AGREEMENT_TOURIST_VIP_REDUNDANT', vertical: VerticalEnum.TOURIST }
        ];
        query.mockReturnValue({ data: detail });
        const { container } = show();
        expect(screen.getByText(/ya recibe Turista VIP con otro plan/)).toBeVisible();
        expect(screen.queryByText(/En espera de que se resuelvan/)).toBeNull();
        expect(container.textContent).not.toContain('AGREEMENT_');
    });
    it.each([
        'OFFERED',
        'ACTIVE',
        'ENDED',
        'WITHDRAWN'
    ] as const)('renders %s with terms and no fabricated payer', (status) => {
        const detail = agreementDetail();
        detail.status = status;
        query.mockReturnValue({ data: detail });
        show();
        expect(screen.getByRole('heading', { name: detail.tradeName })).toBeInTheDocument();
        expect(screen.getByText('Sin pagador')).toBeInTheDocument();
        expect(screen.getByText('Extra photos × 2')).toBeInTheDocument();
        expect(screen.getByText('Photo session')).toBeInTheDocument();
        expect(screen.getByRole('table', { name: 'Versiones del acuerdo' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Pagos' })).not.toBeInTheDocument();
    });
    it('warns about the missing Partner profile without blocking the offer', () => {
        show();
        expect(screen.getByText(/todavía no tiene un perfil de Partner/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Generar enlace' })).toBeEnabled();
    });
    it('omits the Partner notice when a profile exists', () => {
        const detail = agreementDetail();
        detail.customer.hasPartnerProfile = true;
        query.mockReturnValue({ data: detail });
        show();
        expect(screen.queryByText(/todavía no tiene un perfil de Partner/)).not.toBeInTheDocument();
    });
    it('links the resolved payer and its misaligned Partner child and open mark', () => {
        const detail = agreementDetail();
        detail.payer = {
            subscriptionId: 'payer',
            status: 'ACTIVE',
            nextChargeAt: null,
            graceEndsAt: null,
            serviceEndsAt: null,
            endsIfScheduledAt: null
        };
        detail.children = [
            {
                subscriptionId: 'child',
                vertical: VerticalEnum.PARTNER,
                status: 'SUSPENDED',
                misaligned: true,
                openMarkId: 'mark'
            }
        ];
        detail.openMarks = [
            { markId: 'mark', reason: 'HIJA_DE_ACUERDO_DESALINEADA', subscriptionId: 'child' },
            { markId: 'other', reason: 'SOMETHING_NEW', subscriptionId: 'child' }
        ];
        query.mockReturnValue({ data: detail });
        show();
        expect(screen.getByRole('link', { name: 'Activa' })).toHaveAttribute(
            'href',
            '/clientes/suscripciones/payer'
        );
        expect(screen.queryByText(/HIJA_DE_ACUERDO|SOMETHING_NEW/)).toBeNull();
        expect(
            screen.getByRole('link', { name: 'Suscripción hija desalineada con el acuerdo' })
        ).toHaveAttribute('href', '/clientes/suscripciones/child');
        expect(screen.getByRole('link', { name: 'Marca sin descripción' })).toBeVisible();
        expect(screen.getByText('Estado desalineado con el pagador')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Realinear verticales' })).toBeVisible();
    });
    it.each(['end', 'reoffer'])('wires the payer state into %s actions', (action) => {
        const detail = agreementDetail();
        detail.status = 'ACTIVE';
        detail.payer = {
            subscriptionId: 'payer',
            status: 'CANCEL_SCHEDULED',
            nextChargeAt: null,
            graceEndsAt: null,
            serviceEndsAt: '2027-02-01T03:00:00Z',
            endsIfScheduledAt: null
        };
        query.mockReturnValue({ data: detail });
        show();
        if (action === 'reoffer') {
            expect(screen.getByText(/ya podés ofrecerle un acuerdo con tarjeta/)).toBeVisible();
            expect(screen.getByRole('link', { name: 'Nuevo acuerdo' })).toHaveAttribute(
                'href',
                `/clientes/acuerdos/nuevo?fromAgreement=${detail.agreementId}`
            );
        } else {
            fireEvent.click(screen.getByRole('button', { name: 'Terminar acuerdo' }));
            expect(screen.getByRole('radio', { name: 'Ahora' })).toBeVisible();
            expect(screen.getByText('Fin del servicio: 01/02/2027')).toBeVisible();
        }
    });
    it('shows Payments only for MANUAL', () => {
        const detail = agreementDetail();
        detail.versions[0]!.paymentMethod = 'MANUAL';
        query.mockReturnValue({ data: detail });
        show();
        expect(screen.getByRole('heading', { name: 'Pagos' })).toBeInTheDocument();
    });
    it('shows the open installment in pesos and its last day as the market calendar has it', () => {
        const detail = agreementDetail();
        detail.versions[0]!.paymentMethod = 'MANUAL';
        detail.openInstallment = INSTALLMENT;
        query.mockReturnValue({ data: detail });
        show();
        expect(screen.getByText('Último día para pagar: 10/01/2027')).toBeVisible();
        expect(screen.getByText(/12\.345,67 ARS/)).toBeVisible();
    });
    it('tells when the agreement ended, and its link state once', () => {
        const detail = agreementDetail();
        detail.endedAt = '2027-01-02T01:00:00.000Z';
        query.mockReturnValue({ data: detail });
        show();
        expect(screen.getByText('Terminó el 01/01/2027')).toBeVisible();
        expect(screen.getAllByText(/Sin enlace/)).toHaveLength(1);
    });
    describe('a link that is shown only once', () => {
        const url = 'https://example.test/pt/acuerdo/#t=test-only';
        const generate = async () => {
            vi.stubEnv('VITE_API_URL', 'https://api.example.test');
            http.mockImplementation(
                async () =>
                    new Response(
                        JSON.stringify({
                            success: true,
                            data: { url, expiresAt: '2027-02-01T12:00:00.000Z', locale: 'pt' }
                        }),
                        { status: 201 }
                    )
            );
            const client = new QueryClient();
            const view = render(page(client));
            fireEvent.click(screen.getByRole('button', { name: 'Generar enlace' }));
            await screen.findByDisplayValue(url);
            return () => view.rerender(page(client));
        };
        it('survives a failed reread of the agreement', async () => {
            const rerender = await generate();
            query.mockReturnValue({
                data: agreementDetail(),
                isError: true,
                error: new ApiError('private', { status: 500 })
            });
            rerender();
            expect(screen.getByRole('button', { name: 'Reintentar' })).toBeVisible();
            expect(screen.getByDisplayValue(url)).toBeVisible();
        });
        it('does not pass to another offered version', async () => {
            const rerender = await generate();
            const next = agreementDetail();
            next.versions[0]!.versionId = '99999999-9999-4999-8999-999999999999';
            query.mockReturnValue({ data: next });
            rerender();
            expect(screen.getByRole('button', { name: 'Generar enlace' })).toBeVisible();
            expect(screen.queryByDisplayValue(url)).toBeNull();
        });
    });
    it('shows loading', () => {
        query.mockReturnValue({ isPending: true });
        show();
        expect(screen.getByRole('status')).toHaveTextContent('Cargando');
    });
    it('shows 404 without leaking server content', () => {
        query.mockReturnValue({ isError: true, error: new ApiError('private', { status: 404 }) });
        show();
        expect(screen.getByRole('alert')).toHaveTextContent('No se encontró el acuerdo.');
    });
});
