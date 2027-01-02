import es from '@repo/i18n/locales/es/admin-billing.json';
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { isRedirect } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingPlanChangeScreen } from '@/features/billing-plan-change/components/BillingPlanChangeScreen';
import { planChangeOptionsPath } from '@/features/billing-plan-change/hooks/useBillingPlanChange';
import { ApiError } from '@/lib/errors';
import {
    currentId,
    id,
    inspection,
    nothingToChoose,
    option,
    press,
    targetId
} from './plan-change-screen.fixtures';

const fetchApi = vi.fn();
vi.mock('@tanstack/react-router', async (importOriginal) => importOriginal());
let permissions: PermissionEnum[] = [PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN];
vi.mock('@/lib/api/client', () => ({ fetchApi: (...args: unknown[]) => fetchApi(...args) }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock(
    '@/hooks/use-translations',
    async () => (await import('./translations-mock')).translationsMock
);

function setup(
    result: object,
    optionsError?: Error,
    targetDirection: 'UP' | 'DOWN' = 'DOWN',
    inspectionOverride: object = inspection,
    nextChargeAt: string | null = '2026-12-01T03:00:00.000Z'
) {
    fetchApi.mockImplementation(({ method, path }: { method?: string; path: string }) => {
        if (method === 'POST') return Promise.resolve({ data: { data: result } });
        if (path === planChangeOptionsPath(id) && optionsError) return Promise.reject(optionsError);
        if (path === planChangeOptionsPath(id))
            return Promise.resolve({
                data: {
                    data: {
                        subscriptionId: id,
                        vertical: 'accommodation',
                        nextChargeAt,

                        currentCycle: 'monthly',
                        options: [
                            option(currentId, 'Professional', true, 'owner-pro'),
                            option(targetId, 'Basic', false, 'owner-basico', 20000, targetDirection)
                        ]
                    }
                }
            });
        if (path.includes('/plan-change-preview'))
            return Promise.resolve({ data: nothingToChoose });
        return Promise.resolve({ data: { data: inspectionOverride } });
    });
    render(
        <QueryClientProvider
            client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
            <BillingPlanChangeScreen subscriptionId={id} />
        </QueryClientProvider>
    );
}
beforeEach(() => {
    fetchApi.mockReset();
    permissions = [PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN];
});
describe('ACC_10 admin plan change screen', () => {
    it('translates plans and cycle and previews date and next charge before confirming', async () => {
        setup({
            outcome: 'SUCCESSION',
            checkoutUrl: 'https://example.test/checkout',
            firstChargeAt: '2026-12-01T00:00:00.000Z',
            creditDays: 4
        });
        await screen.findByText('Cliente: Cliente Uno');
        const select = screen.getByLabelText(
            es.subscriptionPlanChange.destination
        ) as HTMLSelectElement;
        expect(
            screen.getByText(es.subscriptionPlanChange.current.replace('{plan}', 'Profesional'))
        ).toBeTruthy();
        expect(screen.getByTestId('billing-plan-change-screen').textContent).not.toContain(
            'Professional'
        );
        expect(select.textContent).toContain('Básico · Mensual');
        expect(select.textContent).not.toContain('Basic');
        expect(select.options).toHaveLength(2);
        expect(Array.from(select.options, (option) => option.value)).toEqual(['', targetId]);
        fireEvent.change(select, { target: { value: targetId } });
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.note), {
            target: { value: 'Cliente aceptó' }
        });
        await press(es.subscriptionPlanChange.review);
        expect(screen.getByTestId('billing-plan-change-confirmation').textContent).toContain(
            'Cliente Uno: de Profesional a Básico'
        );
        expect(screen.getByTestId('billing-plan-change-confirmation').textContent).toContain(
            '01/12/2026'
        );
        expect(screen.getByTestId('billing-plan-change-confirmation').textContent).toContain(
            'Próximo cobro:'
        );
        expect(screen.getByTestId('billing-plan-change-confirmation').textContent).toContain(
            '$\u00a0200,00'
        );
        await press(es.subscriptionPlanChange.confirm);
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: `/api/v1/admin/billing-subscription/${id}/plan-change`,
                method: 'POST',
                body: {
                    billingOptionId: targetId,
                    expectedStatus: 'ACTIVE',
                    confirmed: true,
                    note: 'Cliente aceptó'
                }
            })
        );
        expect(screen.getByTestId('billing-plan-change-SUCCESSION').textContent).toContain(
            'El plan actual sigue hasta que el cliente autorice'
        );
        expect(
            (screen.getByLabelText(es.subscriptionPlanChange.checkoutLabel) as HTMLInputElement)
                .value
        ).toBe('https://example.test/checkout');
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
        fireEvent.click(screen.getByRole('button', { name: es.subscriptionPlanChange.copy }));
        await waitFor(() =>
            expect(writeText).toHaveBeenCalledWith('https://example.test/checkout')
        );
        expect(screen.getByTestId('billing-plan-change-SUCCESSION').textContent).toContain('4');
    });

    it('shows when a plan change needs a new checkout', async () => {
        setup(
            { outcome: 'SUCCESSION', checkoutUrl: 'https://example.test/checkout' },
            undefined,
            'UP'
        );
        await screen.findByText('Cliente: Cliente Uno');
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.destination), {
            target: { value: targetId }
        });
        await press(es.subscriptionPlanChange.review);
        expect(screen.getByTestId('billing-plan-change-confirmation').textContent).toContain(
            es.subscriptionPlanChange.previewNeedsCheckout
        );
    });
    it('keeps the end-of-cycle message when the next charge date is unknown', async () => {
        setup(
            {
                outcome: 'DOWNGRADE',
                effectiveAt: null,
                amountMinor: 0,
                surplus: { applicable: false }
            },
            undefined,
            'DOWN',
            inspection,
            null
        );
        await screen.findByText('Cliente: Cliente Uno');
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.destination), {
            target: { value: targetId }
        });
        await press(es.subscriptionPlanChange.review);
        const confirmation =
            screen.getByTestId('billing-plan-change-confirmation').textContent ?? '';
        // A same-cycle downgrade is always applied at the end of the cycle, even when the
        // subscription exposes no next charge date: it never requires a new checkout.
        expect(confirmation).toContain('cierre del ciclo actual');
        expect(confirmation).not.toContain(es.subscriptionPlanChange.previewNeedsCheckout);
        expect(confirmation).toContain('Próximo cobro:');
    });
    it.each([
        [
            {
                outcome: 'DOWNGRADE',
                effectiveAt: '2026-12-01T00:00:00.000Z',
                amountMinor: 0,
                surplus: { applicable: false }
            },
            'DOWNGRADE',
            'se aplicará'
        ],
        [{ outcome: 'REGRET', amountMinor: 1000 }, 'REGRET', 'revirtió']
    ])('shows %s outcome', async (result, outcome, message) => {
        setup(result);
        await screen.findByText('Cliente: Cliente Uno');
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.destination), {
            target: { value: targetId }
        });
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        expect((await screen.findByTestId(`billing-plan-change-${outcome}`)).textContent).toContain(
            message
        );
    });
    it('gates the screen with the action permission', () => {
        permissions = [];
        setup({ outcome: 'REGRET', amountMinor: 0 });
        expect(screen.queryByTestId('billing-plan-change-screen')).toBeNull();
    });
    it('explains that Partner plan changes require revocation and reconfiguration', async () => {
        setup(
            { outcome: 'REGRET', amountMinor: 0 },
            new ApiError('Partner plan changes are not supported.', {
                status: 422,
                code: 'VALIDATION_ERROR',
                body: {
                    success: false,
                    error: {
                        code: 'VALIDATION_ERROR',
                        details: { reason: 'PARTNER_PLAN_CHANGE_UNSUPPORTED' }
                    }
                }
            })
        );
        expect(await screen.findByRole('alert')).toHaveTextContent(
            es.subscriptionPlanChange.partnerUnsupported
        );
    });
    it('requires the action 10 permission in beforeLoad', async () => {
        const { Route } = await import(
            '@/routes/_authed/clientes/suscripciones/$subscriptionId.plan-change'
        );
        const beforeLoad = Route.options.beforeLoad as (input: unknown) => unknown;
        expect(
            beforeLoad({
                context: {
                    permissions: [
                        PermissionEnum.ACCESS_API_ADMIN,
                        PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN
                    ]
                }
            })
        ).toBeUndefined();
        let error: unknown;
        try {
            beforeLoad({
                context: {
                    permissions: [
                        PermissionEnum.ACCESS_API_ADMIN,
                        PermissionEnum.BILLING_PAUSE_SUBSCRIPTION
                    ]
                }
            });
        } catch (caught) {
            error = caught;
        }
        expect(isRedirect(error)).toBe(true);
    });
    it('does not submit a plan change when the subscription is no longer ACTIVE', async () => {
        const mutableInspection = {
            status: 'ACTIVE',
            billingOptionId: currentId,
            subject: { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', displayName: 'Cliente Uno' },
            currentPlan: { planName: 'Professional', planSlug: 'owner-pro', cycle: 'monthly' }
        };
        setup({ outcome: 'REGRET', amountMinor: 0 }, undefined, 'DOWN', mutableInspection);
        await screen.findByText('Cliente: Cliente Uno');
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.destination), {
            target: { value: targetId }
        });
        await press(es.subscriptionPlanChange.review);
        expect(screen.getByTestId('billing-plan-change-confirmation')).toBeTruthy();
        // The subscription leaves ACTIVE after the preview rendered but before the
        // operator confirms: the submit guard must read the current status and stop.
        mutableInspection.status = 'PAST_DUE';
        await press(es.subscriptionPlanChange.confirm);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(
            fetchApi.mock.calls.filter(
                ([input]) => (input as { method?: string }).method === 'POST'
            )
        ).toHaveLength(0);
    });
});

describe('HOS-2238 admin plan change refusals', () => {
    async function confirmChange(
        postError: unknown,
        current: object = inspection,
        onPost?: () => void
    ) {
        setup({}, undefined, 'DOWN', current);
        const post = fetchApi.getMockImplementation();
        fetchApi.mockImplementation((input: { method?: string; path: string }) => {
            if (input.method !== 'POST') return post?.(input);
            onPost?.();
            return Promise.reject(postError);
        });
        await screen.findByText('Cliente: Cliente Uno');
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.destination), {
            target: { value: targetId }
        });
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
    }

    it('explains a subscription without a declared payer email instead of the generic error', async () => {
        await confirmChange(
            new ApiError('Unprocessable', {
                status: 422,
                body: {
                    success: false,
                    error: {
                        code: 'VALIDATION_ERROR',
                        reason: 'PAYER_EMAIL_UNDECLARED',
                        details: { reason: 'PAYER_EMAIL_UNDECLARED' }
                    }
                }
            })
        );
        expect(await screen.findByRole('alert')).toHaveTextContent(
            es.subscriptionPlanChange.payerEmailUndeclared
        );
    });

    it('keeps the destination fixed while the change is being sent', async () => {
        // Arrange: the answer stays pending, so a refusal could still arrive for this option.
        let refuse: (error: unknown) => void = () => undefined;
        const pending = new Promise((_resolve, reject) => {
            refuse = reject;
        });
        setup({});
        const answer = fetchApi.getMockImplementation();
        fetchApi.mockImplementation((input: { method?: string; path: string }) =>
            input.method === 'POST' ? pending : answer?.(input)
        );
        await screen.findByText('Cliente: Cliente Uno');
        const destination = screen.getByLabelText(es.subscriptionPlanChange.destination);
        fireEvent.change(destination, { target: { value: targetId } });
        await press(es.subscriptionPlanChange.review);

        // Act
        await press(es.subscriptionPlanChange.confirm);

        // Assert
        await waitFor(() => expect(destination).toBeDisabled());
        refuse(new ApiError('Conflict', { status: 409, body: { error: {} } }));
        await waitFor(() => expect(destination).toBeEnabled());
        expect(destination).toHaveValue(targetId);
    });

    it('keeps the generic error for any other refusal', async () => {
        await confirmChange(new ApiError('Conflict', { status: 409, body: { error: {} } }));
        expect(await screen.findByRole('alert')).toHaveTextContent(es.subscriptionPlanChange.error);
    });

    it('keeps the error when the subscription is no longer ACTIVE after the refusal', async () => {
        const current = { ...inspection };
        await confirmChange(
            new ApiError('Conflict', { status: 409, body: { error: {} } }),
            current,
            () => {
                current.status = 'PAST_DUE';
            }
        );
        expect(await screen.findByText(es.subscriptionPlanChange.unavailable)).toBeTruthy();
        expect(screen.getByRole('alert')).toHaveTextContent(es.subscriptionPlanChange.error);
    });
});
