import esAdminEntities from '@repo/i18n/locales/es/admin-entities.json';
import { PermissionEnum } from '@repo/schemas';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { PartnerBillingSetupCard } from '../PartnerBillingSetupCard';

const mocks = vi.hoisted(() => ({
    permissions: [] as string[],
    mutateAsync: vi.fn(),
    register: vi.fn(),
    billing: null as unknown
}));
const preview = {
    data: {
        agreement: null,
        partner: { id: '27f9b37c-8d07-4f93-8340-6819e8740517', name: 'Socio de prueba' },
        ownerUserId: '20b9b37c-8d07-4f93-8340-6819e8740517',
        owner: { name: 'Ana García', email: 'ana@example.com' },
        options: [
            {
                billingOptionId: '31b9b37c-8d07-4f93-8340-6819e8740517',
                planVersionId: '40b9b37c-8d07-4f93-8340-6819e8740517',
                planName: 'Silver',
                planSlug: 'partner-silver',
                cycle: 'monthly' as const,
                amountMinor: 120000,
                currency: 'ARS',
                paymentMethods: ['MANUAL'] as ('CARD' | 'MANUAL')[]
            }
        ],
        effect: 'x' as const
    },
    isLoading: false,
    isError: false
};
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => mocks.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'es',
        t: (key: string) =>
            key
                .split('.')
                .slice(1)
                .reduce<unknown>(
                    (value, part) =>
                        typeof value === 'object' && value !== null
                            ? (value as Record<string, unknown>)[part]
                            : undefined,
                    esAdminEntities as unknown
                ) as string
    })
}));
vi.mock('../../hooks/usePartnerBillingSetup', () => ({
    usePartnerBillingSetupPreview: () => preview,
    usePartnerBillingSetupMutation: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
    partnerBillingSetupErrorKey: () => 'admin-entities.partnerBillingSetup.errors.commitmentTaken',
    partnerBillingSetupCycleKey: (cycle: string) =>
        `admin-entities.partnerBillingSetup.cycle.${cycle}`
}));
vi.mock('../../hooks/usePartnerManualPayments', () => ({
    usePartnerManualPayments: () => mocks.billing
}));

describe('PartnerBillingSetupCard', () => {
    beforeEach(() => {
        mocks.permissions = [
            PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
            PermissionEnum.PARTNER_CONFIGURE_BILLING,
            PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT
        ];
        mocks.billing = {
            isLoading: false,
            isError: false,
            subscription: null,
            installments: [],
            register: { isPending: false, mutate: mocks.register }
        };
        mocks.register.mockReset();
        mocks.mutateAsync.mockReset().mockResolvedValue({ created: true });
    });

    it('shows the action to a permitted user and requires an option and a nonblank reason', async () => {
        render(<PartnerBillingSetupCard partnerId={preview.data.partner.id} />);
        expect(screen.getByText('Plan y pago del Partner')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Configurar plan y pago' }));
        expect(screen.getByText(/\$ 1\.200,00/)).toBeInTheDocument();
        const review = screen.getByRole('button', { name: 'Revisar' });
        expect(review).toBeDisabled();
        fireEvent.click(screen.getByRole('radio'));
        expect(screen.getByRole('radio')).toBeChecked();
        expect(review).toBeDisabled();
        const reason = screen.getByLabelText('Motivo');
        await userEvent.type(reason, '   ');
        expect(review).toBeDisabled();
        await userEvent.clear(reason);
        await userEvent.type(reason, 'Alta de plan acordada');
        expect(review).toBeEnabled();
    });

    it('reviews without writing, then confirms with the explicit request body', async () => {
        render(<PartnerBillingSetupCard partnerId={preview.data.partner.id} />);
        await userEvent.click(screen.getByRole('button', { name: 'Configurar plan y pago' }));
        fireEvent.click(screen.getByRole('radio'));
        await userEvent.type(screen.getByLabelText('Motivo'), ' Alta acordada ');
        await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
        expect(screen.getByTestId('partner-billing-setup-confirmation')).toHaveTextContent(
            'Socio de prueba'
        );
        expect(screen.getByTestId('partner-billing-setup-confirmation')).toHaveTextContent(
            'Ana García'
        );
        expect(screen.getByTestId('partner-billing-setup-confirmation')).toHaveTextContent(
            'ana@example.com'
        );
        expect(screen.getByTestId('partner-billing-setup-confirmation')).not.toHaveTextContent(
            preview.data.ownerUserId
        );
        expect(screen.getByTestId('partner-billing-setup-confirmation')).toHaveTextContent(
            'Manual'
        );
        expect(mocks.mutateAsync).toHaveBeenCalledTimes(0);
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(mocks.mutateAsync).toHaveBeenCalledWith({
            billingOptionId: preview.data.options[0]!.billingOptionId,
            paymentMethod: 'MANUAL',
            reason: 'Alta acordada',
            confirm: true
        });
    });

    it('HOS-2196 lets the team choose card when the plan accepts both and shows the one-use link', async () => {
        preview.data.options[0]!.paymentMethods = ['CARD', 'MANUAL'];
        mocks.mutateAsync.mockResolvedValueOnce({
            created: true,
            checkoutUrl: 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=abc'
        });
        render(<PartnerBillingSetupCard partnerId={preview.data.partner.id} />);
        await userEvent.click(screen.getByRole('button', { name: 'Configurar plan y pago' }));
        fireEvent.click(screen.getAllByRole('radio')[0]!);
        const review = screen.getByRole('button', { name: 'Revisar' });
        await userEvent.type(screen.getByLabelText('Motivo'), 'Alta con tarjeta');
        expect(review).toBeDisabled();
        fireEvent.click(screen.getByRole('radio', { name: /Tarjeta/ }));
        expect(review).toBeEnabled();
        await userEvent.click(review);
        expect(screen.getByTestId('partner-billing-setup-confirmation')).toHaveTextContent(
            'Tarjeta'
        );
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(mocks.mutateAsync).toHaveBeenCalledWith({
            billingOptionId: preview.data.options[0]!.billingOptionId,
            paymentMethod: 'CARD',
            reason: 'Alta con tarjeta',
            confirm: true
        });
        expect(await screen.findByTestId('partner-billing-setup-link')).toHaveTextContent(
            'un solo uso'
        );
        expect(screen.getByDisplayValue(/preapproval_id=abc/)).toBeInTheDocument();
        preview.data.options[0]!.paymentMethods = ['MANUAL'];
    });

    it('renders no action buttons without the dedicated permission', () => {
        mocks.permissions = [
            PermissionEnum.PARTNER_MANAGE,
            PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
        ];
        render(<PartnerBillingSetupCard partnerId={preview.data.partner.id} />);
        expect(screen.getByText('Plan y pago del Partner')).toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it.each([
        ['ARS', '$\u00a01.200,00'],
        ['USD', 'US$\u00a01.200,00'],
        ['BRL', 'BRL\u00a01.200,00'],
        ['XYZ', 'XYZ\u00a01.200,00']
    ])('shows the %s manual subscription and registers its installment with the note', async (currency, amount) => {
        mocks.billing = {
            isLoading: false,
            isError: false,
            subscription: {
                id: 'subscription-1',
                plan: { planName: 'Silver' },
                cycle: 'monthly',
                status: 'ACTIVE',
                price: { amountMinor: 120000, currency, cycle: 'monthly' }
            },
            installments: [
                { id: 'payment-1', periodStart: '2026-11-01T00:00:00.000Z', status: 'AWAITING' }
            ],
            register: { isPending: false, mutate: mocks.register }
        };
        render(
            <PartnerBillingSetupCard
                partnerId={preview.data.partner.id}
                ownerUserId="20b9b37c-8d07-4f93-8340-6819e8740517"
            />
        );
        expect(screen.getByText(/Silver/)).toBeInTheDocument();
        expect(
            screen.getAllByText(
                (_text, element) =>
                    element?.tagName === 'P' && Boolean(element.textContent?.includes(amount))
            )
        ).toHaveLength(2);
        await userEvent.type(
            screen.getByLabelText('Nota interna opcional'),
            'Transferencia recibida'
        );
        await userEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
        expect(mocks.register).toHaveBeenCalledWith({
            manualPaymentId: 'payment-1',
            note: 'Transferencia recibida'
        });
        expect(
            screen.queryByRole('button', { name: 'Configurar plan y pago' })
        ).not.toBeInTheDocument();
    });

    it('shows the translated conflict message for a 409', async () => {
        mocks.mutateAsync.mockRejectedValueOnce(new ApiError('Conflict', { status: 409 }));
        render(<PartnerBillingSetupCard partnerId={preview.data.partner.id} />);
        await userEvent.click(screen.getByRole('button', { name: 'Configurar plan y pago' }));
        fireEvent.click(screen.getByRole('radio'));
        await userEvent.type(screen.getByLabelText('Motivo'), 'Alta acordada');
        await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'El dueño ya tiene una suscripción incompatible.'
        );
    });
});
