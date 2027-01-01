import { VerticalEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementDetailScreen } from '@/features/billing-agreements/components/detail/AgreementDetailScreen';
import { ApiError } from '@/lib/errors';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const query = vi.hoisted(() => vi.fn());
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
        params,
        children
    }: {
        to: string;
        params: Record<string, string>;
        children: ReactNode;
    }) => (
        <a
            href={Object.entries(params).reduce(
                (path, [key, value]) => path.replace(`$${key}`, value),
                to
            )}
        >
            {children}
        </a>
    )
}));
function show() {
    return render(
        <QueryClientProvider client={new QueryClient()}>
            <AgreementDetailScreen agreementId="agreement" />
        </QueryClientProvider>
    );
}
beforeEach(() =>
    query.mockReturnValue({ data: agreementDetail(), isPending: false, isError: false })
);

describe('AgreementDetailScreen', () => {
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
            serviceEndsAt: null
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
        detail.openMarks = [{ markId: 'mark', reason: 'MOT:25', subscriptionId: 'child' }];
        query.mockReturnValue({ data: detail });
        show();
        expect(screen.getByRole('link', { name: 'Activa' })).toHaveAttribute(
            'href',
            '/clientes/suscripciones/payer'
        );
        expect(screen.getByRole('link', { name: 'MOT:25' })).toHaveAttribute(
            'href',
            '/clientes/suscripciones/child'
        );
        expect(screen.getByText('Estado desalineado con el pagador')).toBeInTheDocument();
    });
    it('shows Payments only for MANUAL', () => {
        const detail = agreementDetail();
        detail.versions[0]!.paymentMethod = 'MANUAL';
        query.mockReturnValue({ data: detail });
        show();
        expect(screen.getByRole('heading', { name: 'Pagos' })).toBeInTheDocument();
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
