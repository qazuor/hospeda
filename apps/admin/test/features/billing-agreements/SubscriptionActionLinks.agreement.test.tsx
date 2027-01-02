import { PermissionEnum } from '@repo/schemas';
import { screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SubscriptionDetailScreen } from '@/features/billing-subscriptions/components/SubscriptionDetailScreen';
import { SubscriptionsListScreen } from '@/features/billing-subscriptions/components/SubscriptionsListScreen';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { BASE, PLAN } from './private-plan-fixture';

vi.unmock('@/hooks/use-translations');
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    Link: ({
        to,
        params = {},
        children,
        ...rest
    }: {
        to: string;
        params?: Record<string, string>;
        children: ReactNode;
    }) => (
        <a
            {...rest}
            href={Object.entries(params).reduce(
                (path, [name, value]) => path.replace(`$${name}`, value),
                to
            )}
        >
            {children}
        </a>
    )
}));
const state = vi.hoisted(() => ({
    permissions: [] as PermissionEnum[],
    detail: {} as Record<string, unknown>
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/features/billing-subscriptions/hooks/useAdminSubscriptionDetail', () => ({
    useAdminSubscriptionDetail: () => ({ data: state.detail })
}));
vi.mock('@/features/billing-subscriptions/hooks/useAdminSubscriptions', () => ({
    useAdminSubscriptions: () => ({ data: { items: [state.detail], pagination: { total: 1 } } })
}));
vi.mock('@/features/billing-subscriptions/components/ManualInstallmentsSection', () => ({
    ManualInstallmentsSection: () => <p>Manual controls</p>
}));
vi.mock('@/features/billing-subscriptions/components/LateManualPaymentSection', () => ({
    LateManualPaymentSection: () => <p>Late controls</p>
}));

beforeEach(() => {
    state.permissions = [
        PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS,
        PermissionEnum.BILLING_CANCEL_SUBSCRIPTION,
        PermissionEnum.BILLING_PAUSE_SUBSCRIPTION,
        PermissionEnum.BILLING_GRANT_COMPLIMENTARY,
        PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN,
        PermissionEnum.BILLING_SETTLE_EXTERNAL
    ];
    state.detail = {
        id: BASE,
        agreementId: PLAN,
        class: 'ACUERDO',
        paymentMethod: 'MANUAL',
        status: 'ACTIVE',
        owner: null,
        vertical: null,
        plan: null,
        planVersion: null,
        price: null,
        pause: null,
        courtesy: null,
        createdAt: '2027-01-01T00:00:00.000Z',
        cycle: 'monthly'
    };
});
const actions = () => within(screen.getByTestId('subscription-action-links'));
describe('agreement subscription screens', () => {
    it('wires the payer class and agreement into its three permitted actions', () => {
        renderWithProviders(<SubscriptionDetailScreen subscriptionId={BASE} />);
        expect(actions().getAllByRole('link')).toHaveLength(4);
        for (const action of ['cancellation', 'revocation', 'refunds'])
            expect(screen.getByTestId(`subscription-action-${action}`)).toBeVisible();
        expect(screen.getByRole('link', { name: 'Ver cobros y devoluciones' })).toBeVisible();
        for (const action of ['pause', 'plan-change', 'courtesy'])
            expect(screen.queryByTestId(`subscription-action-${action}`)).toBeNull();
        expect(actions().getByText('Por acuerdo')).toHaveAttribute(
            'href',
            `/clientes/acuerdos/${PLAN}`
        );
        expect(screen.queryByText('Manual controls')).toBeNull();
        expect(screen.queryByText('Late controls')).toBeNull();
    });
    it('shows only the agreement link for a child despite all act permissions', () => {
        state.detail = {
            ...state.detail,
            class: 'PRINCIPAL',
            paymentMethod: 'AGREEMENT',
            vertical: 'partner'
        };
        renderWithProviders(<SubscriptionDetailScreen subscriptionId={BASE} />);
        expect(actions().getAllByRole('link')).toHaveLength(1);
        expect(screen.queryByRole('link', { name: 'Ver cobros y devoluciones' })).toBeNull();
        expect(screen.queryByText('Manual controls')).toBeNull();
        expect(screen.queryByText('Late controls')).toBeNull();
    });
    it('does not expose payer acts without agreement permission', () => {
        state.permissions = state.permissions.filter(
            (permission) => permission !== PermissionEnum.BILLING_MANAGE_AGREEMENTS
        );
        renderWithProviders(<SubscriptionDetailScreen subscriptionId={BASE} />);
        expect(actions().queryAllByRole('link')).toHaveLength(0);
        expect(actions().getByText('Por acuerdo')).toBeVisible();
        expect(screen.queryByRole('link', { name: 'Ver cobros y devoluciones' })).toBeNull();
    });
    it('retains ordinary subscription actions and manual controls', () => {
        state.detail = { ...state.detail, class: 'PRINCIPAL', agreementId: null };
        renderWithProviders(<SubscriptionDetailScreen subscriptionId={BASE} />);
        expect(actions().getAllByRole('link')).toHaveLength(6);
        expect(screen.getByText('Manual controls')).toBeVisible();
        expect(screen.getByText('Late controls')).toBeVisible();
    });
    it('labels a payer as an agreed plan in the list', () => {
        renderWithProviders(
            <SubscriptionsListScreen
                filters={{ page: 1, pageSize: 20 }}
                search=""
                onSearchChange={vi.fn()}
                onFiltersChange={vi.fn()}
            />
        );
        expect(screen.getAllByText('Plan acordado')).toHaveLength(2);
    });
    it('names the agreement without a link for whoever cannot open it', () => {
        state.permissions = [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];
        state.detail = { ...state.detail, class: 'PRINCIPAL', paymentMethod: 'AGREEMENT' };
        renderWithProviders(
            <SubscriptionsListScreen
                filters={{ page: 1, pageSize: 20 }}
                search=""
                onSearchChange={vi.fn()}
                onFiltersChange={vi.fn()}
            />
        );
        expect(screen.getByText('Por acuerdo', { selector: 'span' })).toBeVisible();
        expect(screen.queryByRole('link', { name: 'Por acuerdo' })).toBeNull();
    });
    it('links a child to its agreement in the list', () => {
        state.detail = {
            ...state.detail,
            class: 'PRINCIPAL',
            paymentMethod: 'AGREEMENT',
            vertical: 'partner'
        };
        renderWithProviders(
            <SubscriptionsListScreen
                filters={{ page: 1, pageSize: 20 }}
                search=""
                onSearchChange={vi.fn()}
                onFiltersChange={vi.fn()}
            />
        );
        expect(screen.getByText('Por acuerdo')).toHaveAttribute(
            'href',
            `/clientes/acuerdos/${PLAN}`
        );
    });
});
