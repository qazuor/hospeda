/** Presentation pieces of a commercial agreement, shared by list, wizard and detail (HOS-3478). */
import type { AdminAgreementVersion, AgreementBlockingRow } from '@repo/schemas';
import { VerticalEnum } from '@repo/schemas';
import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AgreementBlockingList } from '@/features/billing-agreements/components/AgreementBlockingList';
import { AgreementStatusBadges } from '@/features/billing-agreements/components/AgreementStatusBadges';
import { AgreementTermsSummary } from '@/features/billing-agreements/components/AgreementTermsSummary';
import { AgreementVersionsTable } from '@/features/billing-agreements/components/AgreementVersionsTable';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

vi.unmock('@/hooks/use-translations');
vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    Link: ({
        to,
        params,
        search,
        children
    }: {
        to: string;
        params?: { subscriptionId: string };
        search?: { userId?: string };
        children: ReactNode;
    }) => (
        <a
            href={`${to.replace('$subscriptionId', params?.subscriptionId ?? '')}${
                search?.userId ? `?userId=${search.userId}` : ''
            }`}
        >
            {children}
        </a>
    )
}));

const ID = '11111111-1111-4111-8111-111111111111';
const complement = { addonVersionId: ID, slug: 'extra-photos', name: 'Fotos extra', quantity: 2 };

const card: AdminAgreementVersion = {
    versionId: ID,
    versionNumber: 2,
    changeKind: 'DECREASE',
    status: 'ACTIVE',
    paymentMethod: 'CARD',
    amountMinor: 1_234_500,
    currency: 'ARS',
    cycle: 'monthly',
    graceDays: 10,
    lines: [
        {
            vertical: VerticalEnum.ACCOMMODATION,
            planId: ID,
            planVersionId: ID,
            planName: 'Plan a medida',
            complements: [
                complement,
                { addonVersionId: 'b', slug: 'featured-key', name: 'Destacado', quantity: 1 },
                { addonVersionId: 'c', slug: 'raw-key', name: ' ', quantity: 3 }
            ]
        },
        {
            vertical: VerticalEnum.PARTNER,
            planId: ID,
            planVersionId: ID,
            planName: '',
            complements: []
        }
    ],
    items: ['Sesión de fotos', 'Banner en el boletín de julio'],
    activatedAt: '2026-12-02T02:00:00.000Z',
    closedAt: null,
    createdAt: '2026-12-01T12:00:00.000Z'
};

const manual: AdminAgreementVersion = {
    ...card,
    versionId: '22222222-2222-4222-8222-222222222222',
    versionNumber: 1,
    changeKind: 'INITIAL',
    status: 'SUPERSEDED',
    paymentMethod: 'MANUAL',
    cycle: 'annual',
    graceDays: null,
    items: [],
    closedAt: '2026-12-02T02:00:00.000Z'
};

const text = () => document.body.textContent?.replace(/\s/g, ' ') ?? '';

describe('AgreementTermsSummary', () => {
    it('lists complements by name, with the quantity only above one, and never a key', () => {
        render(<AgreementTermsSummary version={card} />);
        expect(screen.getByText('Fotos extra × 2')).toBeInTheDocument();
        expect(screen.getByText('Destacado')).toBeInTheDocument();
        expect(screen.getByText('Complemento sin nombre × 3')).toBeInTheDocument();
        expect(screen.getByText('Plan sin nombre')).toBeInTheDocument();
        expect(text()).not.toMatch(/extra-photos|featured-key|raw-key|11111111/);
    });

    it('shows the free items in order, the price in pesos, the cycle and the CARD grace', () => {
        render(<AgreementTermsSummary version={card} />);
        const items = screen.getByText('Sesión de fotos').closest('ol') as HTMLElement;
        expect(
            within(items)
                .getAllByRole('listitem')
                .map((li) => li.textContent)
        ).toEqual(card.items);
        expect(text()).toContain('$ 12.345,00 ARS');
        expect(screen.getByText('Mensual')).toBeInTheDocument();
        expect(screen.getByText('Tarjeta')).toBeInTheDocument();
        expect(screen.getByText('10 días')).toBeInTheDocument();
        expect(text()).not.toContain('del 1 al 10');
    });

    it('uses the singular for one grace day', () => {
        render(<AgreementTermsSummary version={{ ...card, graceDays: 1 }} />);
        expect(screen.getByText('1 día')).toBeInTheDocument();
    });

    it('shows the calendar and no grace for a MANUAL version, without an items block', () => {
        render(<AgreementTermsSummary version={{ ...manual, graceDays: 5 }} />);
        expect(
            screen.getByText('Se paga del 1 al 10. Sin pago registrado, se suspende el 11.')
        ).toBeInTheDocument();
        expect(screen.queryByText('Gracia')).not.toBeInTheDocument();
        expect(screen.queryByText('Ítems incluidos')).not.toBeInTheDocument();
        expect(screen.getByText('Anual')).toBeInTheDocument();
    });
});

describe('AgreementVersionsTable', () => {
    it('lists versions newest first, with their days on the Argentine calendar', () => {
        render(<AgreementVersionsTable versions={[manual, card]} />);
        const rows = screen.getAllByRole('row').slice(1);
        expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
            '2',
            '1'
        ]);
        expect(rows[0]).toHaveTextContent('Rebaja');
        expect(rows[0]).toHaveTextContent('Vigente');
        // 02:00 UTC of the 2nd is still the 1st in Argentina.
        expect(rows[0]).toHaveTextContent('01/12/2026');
        expect(rows[0]).not.toHaveTextContent('02/12/2026');
        expect(rows[1]).toHaveTextContent('Reemplazada');
        expect(rows[1]).toHaveTextContent('Pago manual');
    });
});

describe('AgreementStatusBadges', () => {
    it('names the agreement and the payer states in words', () => {
        render(
            <AgreementStatusBadges
                status="ACTIVE"
                payerStatus="GRACE_PERIOD"
            />
        );
        expect(screen.getByText('Activo')).toBeInTheDocument();
        expect(screen.getByText('Pago: En período de gracia')).toBeInTheDocument();
    });

    it('says nothing about a payer when there is none', () => {
        render(<AgreementStatusBadges status="OFFERED" />);
        expect(screen.getByText('Ofrecido')).toBeInTheDocument();
        expect(text()).not.toContain('Pago:');
    });
});

describe('AgreementBlockingList', () => {
    const rows: AgreementBlockingRow[] = [
        {
            kind: 'SUBSCRIPTION',
            id: ID,
            vertical: VerticalEnum.VENUE,
            status: 'ACTIVE',
            paymentMethod: 'CARD'
        },
        {
            kind: 'PERMANENT_GRANT',
            id: '33333333-3333-4333-8333-333333333333',
            vertical: VerticalEnum.EXPERIENCE,
            status: 'SOMETHING_NEW',
            paymentMethod: null
        }
    ];

    it('links each row to its subscription or to the permanent grants', () => {
        render(
            <AgreementBlockingList
                rows={rows}
                userId="u1"
            />
        );
        const [subscription, grant] = screen.getAllByRole('listitem');
        expect(within(subscription as HTMLElement).getByRole('link')).toHaveAttribute(
            'href',
            ADMIN_ROUTES.subscriptions.detail.replace('$subscriptionId', ID)
        );
        expect(subscription).toHaveTextContent('Activa');
        expect(subscription).toHaveTextContent('Tarjeta');
        expect(within(grant as HTMLElement).getByRole('link')).toHaveAttribute(
            'href',
            '/clientes/accesos-permanentes?userId=u1'
        );
        expect(grant).toHaveTextContent('Grant permanente');
        expect(grant).toHaveTextContent('Estado no reconocido');
        expect(text()).not.toContain('SOMETHING_NEW');
    });

    it('renders nothing without rows', () => {
        const { container } = render(<AgreementBlockingList rows={[]} />);
        expect(container).toBeEmptyDOMElement();
    });
});
