import es from '@repo/i18n/locales/es/admin-billing.json';
import billingEs from '@repo/i18n/locales/es/billing.json';
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { isRedirect } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { BillingPlanChangeScreen } from '../components/BillingPlanChangeScreen';
import { planChangeOptionsPath } from '../hooks/useBillingPlanChange';

const fetchApi = vi.fn();
vi.mock('@tanstack/react-router', async (importOriginal) => importOriginal());
let permissions: PermissionEnum[] = [PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN];
vi.mock('@/lib/api/client', () => ({ fetchApi: (...args: unknown[]) => fetchApi(...args) }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'es',
        t: (key: string, params?: Record<string, unknown>) => {
            let value: unknown = key.startsWith('billing.') ? billingEs : es;
            const translationKey = key.startsWith('billing.')
                ? key.replace('billing.', '')
                : key.replace('admin-billing.', '');
            for (const segment of translationKey.split('.'))
                value =
                    typeof value === 'object' && value !== null
                        ? (value as Record<string, unknown>)[segment]
                        : undefined;
            return typeof value === 'string'
                ? Object.entries(params ?? {}).reduce(
                      (text, [name, item]) => text.replaceAll(`{${name}}`, String(item)),
                      value
                  )
                : key;
        }
    })
}));
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const currentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const targetId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const inspection = {
    status: 'ACTIVE',
    billingOptionId: currentId,
    subject: { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', displayName: 'Cliente Uno' },
    currentPlan: { planName: 'Professional', planSlug: 'owner-pro', cycle: 'monthly' }
};
const option = (
    billingOptionId: string,
    planName: string,
    current: boolean,
    planSlug = 'owner-pro',
    amountMinor = 10000,
    direction: 'UP' | 'DOWN' = 'DOWN'
) => ({
    billingOptionId,
    planId: crypto.randomUUID(),
    planVersionId: crypto.randomUUID(),
    planName,
    planSlug,
    cycle: 'monthly',
    amountMinor,
    currency: 'ARS',
    current,
    direction: current ? 'NONE' : direction,
    timing: current ? null : direction === 'DOWN' ? 'PERIOD_END' : 'IMMEDIATE'
});
/** A preview that leaves nothing to choose, which is what most changes answer. */
const nothingToChoose = {
    outcome: 'DOWNGRADE',
    amountMinor: 20000,
    effectiveAt: '2026-12-01T03:00:00.000Z',
    listingsToUnpublish: 0
};
/** Presses a screen button once the read of what is left over let it be pressed. */
async function press(name: string) {
    const button = screen.getByRole('button', { name });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
}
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
                    keepSelection: {},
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

describe('AC-14.15 regression: what does not involve complexes or hotels reads as before', () => {
    const commonDowngrade =
        'Confirmá el cambio de Cliente Uno: de Profesional a Básico. Se aplica al cierre del ciclo, el 01/12/2026. El nuevo monto ya rige en Mercado Pago desde que confirmás.Próximo cobro: $\u00a0200,00';

    it.each([
        ['accommodation', 'DOWN', 'PERIOD_END', commonDowngrade],
        ['gastronomy', 'DOWN', 'PERIOD_END', commonDowngrade],
        ['experience', 'DOWN', 'PERIOD_END', commonDowngrade],
        [
            'accommodation',
            'UP',
            'IMMEDIATE',
            `Confirmá el cambio de Cliente Uno: de Profesional a Básico. ${es.subscriptionPlanChange.previewNeedsCheckout}Próximo cobro: $\u00a0200,00`
        ]
    ] as const)('%s %s', async (vertical, direction, timing, text) => {
        fetchApi.mockImplementation(({ path }: { path: string }) => {
            if (path === planChangeOptionsPath(id))
                return Promise.resolve({
                    data: {
                        data: {
                            subscriptionId: id,
                            vertical,
                            nextChargeAt: '2026-12-01T03:00:00.000Z',
                            currentCycle: 'monthly',
                            options: [
                                { ...option(currentId, 'Professional', true), timing: null },
                                {
                                    ...option(
                                        targetId,
                                        'Basic',
                                        false,
                                        'owner-basico',
                                        20000,
                                        direction
                                    ),
                                    timing
                                }
                            ]
                        }
                    }
                });
            if (path.includes('/plan-change-preview'))
                return Promise.resolve({ data: { ...nothingToChoose, listingsToUnpublish: 2 } });
            return Promise.resolve({ data: { data: inspection } });
        });
        render(
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <BillingPlanChangeScreen subscriptionId={id} />
            </QueryClientProvider>
        );
        await screen.findByText('Cliente: Cliente Uno');
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.destination), {
            target: { value: targetId }
        });
        await press(es.subscriptionPlanChange.review);
        expect(screen.getByTestId('billing-plan-change-confirmation').textContent).toBe(text);
        expect(screen.queryByRole('checkbox')).toBeNull();
    });
});

describe('HOS-4488 admin: complexes and hotels', () => {
    const oldest = '11111111-1111-4111-8111-111111111111';
    const newer = '22222222-2222-4222-8222-222222222222';
    const unit = '33333333-3333-4333-8333-333333333333';
    const listings = {
        limitKey: 'max_accommodations',
        targetLimit: 1,
        units: [
            { id: oldest, name: 'Ficha vieja' },
            { id: newer, name: 'Ficha nueva' }
        ],
        selected: []
    };
    const fromCommon = {
        outcome: 'SUCCESSION',
        amountMinor: 20000,
        firstChargeAt: '2026-12-01T00:00:00.000Z',
        fromCommonPlan: true,
        listings
    };
    const posts = () =>
        fetchApi.mock.calls
            .map(([input]) => input as { method?: string; body?: Record<string, unknown> })
            .filter((input) => input.method === 'POST');
    const reads = () =>
        fetchApi.mock.calls.filter(([input]) =>
            (input as { path: string }).path.includes('/plan-change-preview')
        );

    /** Renders the screen with one DOWN destination and picks it. */
    async function choose(args: {
        readonly preview?: () => Promise<unknown>;
        readonly post?: () => Promise<unknown>;
        readonly timing?: 'IMMEDIATE' | 'PERIOD_END';
        readonly vertical?: string;
        readonly status?: string;
    }) {
        const { timing = 'IMMEDIATE', vertical = 'accommodation', status = 'ACTIVE' } = args;
        fetchApi.mockImplementation((input: { method?: string; path: string }) => {
            if (input.method === 'POST')
                return (
                    args.post?.() ??
                    Promise.resolve({ data: { data: { outcome: 'REGRET', amountMinor: 0 } } })
                );
            if (input.path.includes('/plan-change-preview'))
                return args.preview?.() ?? Promise.resolve({ data: fromCommon });
            if (input.path === planChangeOptionsPath(id))
                return Promise.resolve({
                    data: {
                        data: {
                            subscriptionId: id,
                            vertical,
                            nextChargeAt: '2026-12-01T03:00:00.000Z',
                            currentCycle: 'monthly',
                            options: [
                                option(currentId, 'Professional', true),
                                {
                                    ...option(targetId, 'Basic', false, 'owner-basico', 20000),
                                    timing
                                }
                            ]
                        }
                    }
                });
            return Promise.resolve({ data: { data: { ...inspection, status } } });
        });
        render(
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <BillingPlanChangeScreen subscriptionId={id} />
            </QueryClientProvider>
        );
        if (status !== 'ACTIVE') return;
        await screen.findByText('Cliente: Cliente Uno');
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.destination), {
            target: { value: targetId }
        });
    }
    const confirmation = () => screen.getByTestId('billing-plan-change-confirmation').textContent;
    const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;

    it('announces a downgrade the server calls immediate as a new checkout', async () => {
        await choose({ timing: 'IMMEDIATE' });
        await press(es.subscriptionPlanChange.review);
        expect(confirmation()).toContain(es.subscriptionPlanChange.previewNeedsCheckout);
        expect(confirmation()).not.toContain('cierre del ciclo');
        expect(screen.getByTestId('billing-plan-change-from-common').textContent).toBe(
            es.subscriptionPlanChange.fromCommonPlan
        );
    });

    it('lists what is left over, stops at the cap and sends what was ticked', async () => {
        await choose({});
        await screen.findByTestId('plan-change-keep');
        fireEvent.click(box('Ficha nueva'));
        expect(box('Ficha vieja').disabled).toBe(true);
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        await waitFor(() => expect(posts()).toHaveLength(1));
        expect(posts()[0]?.body?.keepSelection).toEqual({ max_accommodations: [newer] });
    });

    it('sends the empty list when nothing is ticked', async () => {
        await choose({});
        await screen.findByTestId('plan-change-keep');
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        await waitFor(() => expect(posts()).toHaveLength(1));
        expect(posts()[0]?.body?.keepSelection).toEqual({ max_accommodations: [] });
    });

    it('shows the stored choice ticked and lets it be cleared, on units too', async () => {
        await choose({
            timing: 'PERIOD_END',
            preview: () =>
                Promise.resolve({
                    data: {
                        ...nothingToChoose,
                        units: [
                            {
                                limitKey: 'max_complex_units',
                                targetLimit: 1,
                                units: [
                                    {
                                        id: unit,
                                        name: 'Cabaña 1',
                                        listingName: 'Del Río',
                                        unitNoun: 'CABIN'
                                    }
                                ],
                                selected: [unit]
                            }
                        ]
                    }
                })
        });
        await screen.findByTestId('plan-change-keep');
        expect(box('Cabaña 1 · Del Río').checked).toBe(true);
        fireEvent.click(box('Cabaña 1 · Del Río'));
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        await waitFor(() => expect(posts()).toHaveLength(1));
        expect(posts()[0]?.body?.keepSelection).toEqual({ max_complex_units: [] });
    });

    it.each(['gastronomy', 'experience'])('asks nothing more for %s', async (vertical) => {
        await choose({ vertical, timing: 'PERIOD_END' });
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        await waitFor(() => expect(posts()).toHaveLength(1));
        expect(posts()[0]?.body?.keepSelection).toEqual({});
        expect(reads()).toHaveLength(0);
    });

    it('does not confirm until what is left over was read, and offers to retry', async () => {
        let fail = true;
        await choose({
            preview: () =>
                fail
                    ? Promise.reject(new ApiError('Boom', { status: 500 }))
                    : Promise.resolve({ data: fromCommon })
        });
        expect(await screen.findByRole('alert')).toHaveTextContent(
            es.subscriptionPlanChange.keep.loadError
        );
        expect(
            screen.getByRole('button', { name: es.subscriptionPlanChange.review })
        ).toBeDisabled();
        fail = false;
        fireEvent.click(screen.getByRole('button', { name: es.subscriptionPlanChange.keep.retry }));
        await screen.findByTestId('plan-change-keep');
        await press(es.subscriptionPlanChange.review);
    });

    it.each([
        ['KEEP_SELECTION_INVALID', 422, {}, es.subscriptionPlanChange.keepSelectionInvalid],
        ['GRACE_PERIOD', 409, {}, es.subscriptionPlanChange.gracePeriod],
        ['SUCCESSION_IN_PROGRESS', 409, {}, es.subscriptionPlanChange.successionInProgress],
        [
            'CHANGE_WINDOW_TOO_SHORT',
            409,
            { availableFrom: '2026-12-03T15:00:00.000Z' },
            es.subscriptionPlanChange.windowTooShort.replace('{date}', '03/12/2026')
        ]
    ])('explains %s and keeps what was chosen', async (reason, status, details, message) => {
        await choose({
            post: () =>
                Promise.reject(
                    new ApiError('Refused', {
                        status,
                        body: {
                            success: false,
                            error: { code: 'CONFLICT', reason, details }
                        }
                    })
                )
        });
        await screen.findByTestId('plan-change-keep');
        fireEvent.click(box('Ficha nueva'));
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.note), {
            target: { value: 'Pidió por teléfono' }
        });
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        expect(await screen.findByRole('alert')).toHaveTextContent(message);
        expect(box('Ficha nueva').checked).toBe(true);
        expect(
            (screen.getByLabelText(es.subscriptionPlanChange.destination) as HTMLSelectElement)
                .value
        ).toBe(targetId);
        expect(
            (screen.getByLabelText(es.subscriptionPlanChange.note) as HTMLTextAreaElement).value
        ).toBe('Pidió por teléfono');
    });

    it('says from when a change too close to the next charge is offered', async () => {
        await choose({
            preview: () =>
                Promise.resolve({
                    data: {
                        outcome: 'UNAVAILABLE',
                        fromCommonPlan: true,
                        availableFrom: '2026-12-03T15:00:00.000Z'
                    }
                })
        });
        expect(
            (await screen.findByTestId('billing-plan-change-available-from')).textContent
        ).toContain('03/12/2026');
    });

    it.each([
        ['PAUSED', es.subscriptionPlanChange.paused],
        ['GRACE_PERIOD', es.subscriptionPlanChange.gracePeriod]
    ])('explains why a %s subscription has no form', async (status, message) => {
        await choose({ status });
        expect(await screen.findByText(message)).toBeTruthy();
        expect(screen.queryByLabelText(es.subscriptionPlanChange.destination)).toBeNull();
    });
});
