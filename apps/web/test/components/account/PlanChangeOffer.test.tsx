import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('@/lib/billing/refresh-subscription-card', () => ({
    scheduleSubscriptionRefresh: refresh
}));

import { PlanChangeOffer } from '@/components/account/PlanChangeOffer.client';

vi.mock('@/lib/billing/pricing-situation', () => ({
    loadPricingSituation: async () => ({ ok: true, data: { situation: 'CHECKOUT' } })
}));

const subscriptionId = '123e4567-e89b-42d3-a456-426614174000';
const currentId = '123e4567-e89b-42d3-a456-426614174001';
const higherId = '123e4567-e89b-42d3-a456-426614174002';
const annualBasicoId = '123e4567-e89b-42d3-a456-426614174004';
const lowerId = '123e4567-e89b-42d3-a456-426614174003';
const catalog = {
    vertical: 'accommodation',
    floor: null,
    trialOffer: null,
    plans: [
        {
            planId: '123e4567-e89b-42d3-a456-426614174011',
            planVersionId: '123e4567-e89b-42d3-a456-426614174012',
            slug: 'owner-basico',
            name: 'Básico',
            description: null,
            pricingOrder: 1,
            rank: 1,
            trialDays: 0,
            inheritsTouristVip: false,
            entitlements: ['publish_accommodations'],
            limits: { max_accommodations: 1 },
            billingOptions: [{ id: currentId, cycle: 'monthly', amount: 250000, currency: 'ARS' }]
        },
        {
            planId: '123e4567-e89b-42d3-a456-426614174021',
            planVersionId: '123e4567-e89b-42d3-a456-426614174022',
            slug: 'owner-pro',
            name: 'Pro',
            description: null,
            pricingOrder: 2,
            rank: 2,
            trialDays: 0,
            inheritsTouristVip: false,
            entitlements: ['publish_accommodations', 'edit_accommodation_info'],
            limits: { max_accommodations: 5, max_photos_per_accommodation: 30 },
            billingOptions: [
                { id: higherId, cycle: 'monthly', amount: 350050, currency: 'ARS' },
                { id: lowerId, cycle: 'annual', amount: 3500000, currency: 'ARS' }
            ]
        }
    ]
};
const response = (body: unknown, status = 200) => ({
    ok: status < 400,
    status,
    json: async () => body
});
let fetchMock: ReturnType<typeof vi.fn>;
let assigned: ReturnType<typeof vi.fn>;

beforeEach(() => {
    refresh.mockClear();
    assigned = vi.fn();
    Object.defineProperty(window, 'location', {
        configurable: true,
        value: {
            pathname: '/es/mi-cuenta/suscripcion/',
            assign: assigned
        }
    });
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/v1/public/plan-catalog'))
            return response({ success: true, data: catalog });
        if (init?.method === 'GET')
            return response({
                success: true,
                data: {
                    status: 'ACTIVE',
                    billingOptionId: currentId,
                    declaredPayerEmail: 'declared@example.test'
                }
            });
        return response({
            success: true,
            data: {
                outcome: 'DOWNGRADE',
                effectiveAt: '2026-12-05T03:00:00.000Z',
                amountMinor: 250000,
                surplus: { applicable: false }
            }
        });
    });
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

/** Clicks the choose button of one billing option, switching period tab when it is not shown. */
function clickOption(id: string) {
    const find = () => document.querySelector(`button[data-billing-option-id="${id}"]`);
    if (!find()) {
        for (const tab of screen.getAllByRole('tab')) {
            fireEvent.click(tab);
            if (find()) break;
        }
    }
    const button = find();
    expect(button, `option ${id} is offered on some period`).not.toBeNull();
    fireEvent.click(button as Element);
}

async function choose(id: string) {
    render(
        <PlanChangeOffer
            subscriptionId={subscriptionId}
            vertical="accommodation"
            locale="es"
        />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
    const list = await screen.findByTestId('plan-change-options');
    expect(
        within(list)
            .getAllByRole('button')
            .map((item) => item.getAttribute('data-billing-option-id'))
    ).toEqual([higherId]);
    clickOption(id);
    // HOS-2218: a row without a declared email leaves the field empty; the payer declares one.
    const email = screen.getByTestId('plan-change-payer-email') as HTMLInputElement;
    if (!email.value) fireEvent.change(email, { target: { value: 'typed@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio' }));
    return list;
}

async function openConfirm({
    declaredPayerEmail,
    rememberedPayerEmail
}: {
    readonly declaredPayerEmail: string | null;
    readonly rememberedPayerEmail: string | null;
}) {
    fetchMock.mockImplementation(async (url: string) => {
        if (url.includes('/api/v1/public/plan-catalog'))
            return response({ success: true, data: catalog });
        if (url.includes('/billing-subscription/payer-email'))
            return response({ success: true, data: { rememberedPayerEmail } });
        return response({
            success: true,
            data: { status: 'ACTIVE', billingOptionId: currentId, declaredPayerEmail }
        });
    });
    render(
        <PlanChangeOffer
            subscriptionId={subscriptionId}
            vertical="accommodation"
            locale="es"
        />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
    await screen.findByTestId('plan-change-options');
    clickOption(higherId);
}

describe('HOS-2616 plan change shows the remembered-email note only on the fallback', () => {
    it('shows the note when the subscription declared none and the field fell back', async () => {
        await openConfirm({ declaredPayerEmail: null, rememberedPayerEmail: 'mp@example.test' });
        expect(screen.getByTestId('remembered-payer-email-note').textContent).toContain(
            'mp@example.test'
        );
        expect(screen.queryByTestId('plan-change-payer-email')).toBeNull();
        fireEvent.click(screen.getByTestId('remembered-payer-email-change'));
        expect((screen.getByTestId('plan-change-payer-email') as HTMLInputElement).value).toBe(
            'mp@example.test'
        );
    });
    it('keeps the plain field when the email comes from the subscription', async () => {
        await openConfirm({
            declaredPayerEmail: 'declared@example.test',
            rememberedPayerEmail: 'mp@example.test'
        });
        expect(screen.queryByTestId('remembered-payer-email-note')).toBeNull();
        expect((screen.getByTestId('plan-change-payer-email') as HTMLInputElement).value).toBe(
            'declared@example.test'
        );
    });
});

describe('P-133 / P-134 plan-change confirmation', () => {
    async function openWithPreview({
        currentOptionId,
        chosenId,
        preview
    }: {
        readonly currentOptionId: string;
        readonly chosenId: string;
        readonly preview: unknown;
    }) {
        fetchMock.mockImplementation(async (url: string) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: catalog });
            if (url.includes('/plan-change-preview'))
                return response({ success: true, data: preview });
            return response({
                success: true,
                data: {
                    status: 'ACTIVE',
                    billingOptionId: currentOptionId,
                    declaredPayerEmail: 'declared@example.test'
                }
            });
        });
        render(
            <PlanChangeOffer
                subscriptionId={subscriptionId}
                vertical="accommodation"
                locale="es"
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
        await screen.findByTestId('plan-change-options');
        clickOption(chosenId);
        return (await screen.findByTestId('plan-change-preview')).textContent;
    }

    it('tells an upgrade only its own case, with amount and first charge', async () => {
        const text = await openWithPreview({
            currentOptionId: currentId,
            chosenId: higherId,
            preview: {
                outcome: 'SUCCESSION',
                amountMinor: 350050,
                firstChargeAt: '2027-01-20T15:00:00.000Z'
            }
        });
        expect(text).toMatch(/3\.500,50/u);
        expect(text).toContain('20 de enero de 2027');
        const offer = screen.getByTestId('plan-change-offer').textContent;
        expect(offer).not.toContain('Si el cambio');
        expect(screen.queryByTestId('plan-change-reductions')).toBeNull();
        expect(
            fetchMock.mock.calls.some(([url]) =>
                String(url).includes(
                    `/billing-subscription/${subscriptionId}/plan-change-preview?billingOptionId=${higherId}`
                )
            )
        ).toBe(true);
    });

    it('tells a downgrade its date, what is reduced and how many listings go down', async () => {
        const text = await openWithPreview({
            currentOptionId: higherId,
            chosenId: currentId,
            preview: {
                outcome: 'DOWNGRADE',
                amountMinor: 250000,
                effectiveAt: '2027-01-13T15:00:00.000Z',
                listingsToUnpublish: 2
            }
        });
        expect(text).toContain('13 de enero de 2027');
        expect(text).toContain('ahora no se te cobra nada');
        expect(screen.getByTestId('plan-change-surplus').textContent).toContain('2 fichas');
        const reductions = within(screen.getByTestId('plan-change-reductions'))
            .getAllByRole('listitem')
            .map((item) => item.textContent ?? '');
        expect(reductions.some((line) => line.endsWith('de 5 a 1'))).toBe(true);
        expect(reductions.some((line) => line.endsWith('ya no está incluido'))).toBe(true);
    });
});

describe('the card after a plan change, and its trigger while the panel is open', () => {
    it('refreshes the card once a change is queued, so it names the plan and offers to undo it', async () => {
        await choose(higherId);
        expect(await screen.findByTestId('plan-change-result')).toHaveTextContent('5 de diciembre');
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button', { name: 'Cambiar de plan' })).toBeDisabled();
    });

    it('does not refresh when the change was refused, and lets the owner try again', async () => {
        const answer = fetchMock.getMockImplementation() as (
            url: string,
            init?: RequestInit
        ) => Promise<unknown>;
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
            init?.method === 'POST'
                ? response({ success: false, error: { code: 'INTERNAL', message: 'x' } }, 500)
                : answer(url, init)
        );
        await choose(higherId);
        await screen.findByTestId('plan-change-result');
        expect(refresh).not.toHaveBeenCalled();
        fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
        expect(await screen.findByTestId('plan-change-options')).toBeInTheDocument();
    });

    it('keeps its trigger in place while open, so the next button does not take its spot', async () => {
        render(
            <PlanChangeOffer
                subscriptionId={subscriptionId}
                vertical="accommodation"
                locale="es"
            />
        );
        const trigger = await screen.findByRole('button', { name: 'Cambiar de plan' });
        fireEvent.click(trigger);
        expect(trigger).toBeInTheDocument();
        expect(trigger).toBeDisabled();
        await screen.findByTestId('plan-change-options');
        expect(trigger).toBeInTheDocument();
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
        fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
        expect(trigger).toBeEnabled();
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });
});

describe('TEST:B8b:14 PlanChangeOffer', () => {
    it('TEST:B8b:25 shows the complete promo loss before confirming', async () => {
        render(
            <PlanChangeOffer
                subscriptionId={subscriptionId}
                vertical="accommodation"
                locale="es"
                promo
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
        await screen.findByTestId('plan-change-options');
        clickOption(higherId);
        expect(screen.getByTestId('plan-change-promo-warning').textContent).toBe(
            'Si cambiás de plan, perdés tu promo: el importe nuevo no lleva el descuento y el código no se puede volver a canjear.'
        );
    });
    it('TEST:B8b:25 discloses deferred courtesy months for a nonmonthly destination', async () => {
        render(
            <PlanChangeOffer
                subscriptionId={subscriptionId}
                vertical="accommodation"
                locale="es"
                courtesyMonths={2}
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
        await screen.findByTestId('plan-change-options');
        clickOption(lowerId);
        expect(screen.getByTestId('plan-change-courtesy-warning').textContent).toBe(
            'Perdés 2 meses de regalo; podés seguir en mensual y conservarlos.'
        );
    });
    it('TEST:B8b:25 reads quarterly choices from the catalog and discloses courtesy loss', async () => {
        const quarterly = '123e4567-e89b-42d3-a456-426614174004';
        const expanded = structuredClone(catalog);
        expanded.plans[1].billingOptions.push({
            id: quarterly,
            cycle: 'quarterly',
            amount: 900000,
            currency: 'ARS'
        });
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: expanded });
            if (init?.method === 'GET')
                return response({
                    success: true,
                    data: { status: 'ACTIVE', billingOptionId: currentId }
                });
            return response({
                success: true,
                data: {
                    outcome: 'DOWNGRADE',
                    effectiveAt: '2026-12-05T03:00:00.000Z',
                    amountMinor: 250000,
                    surplus: { applicable: false }
                }
            });
        });
        render(
            <PlanChangeOffer
                subscriptionId={subscriptionId}
                vertical="accommodation"
                locale="es"
                courtesyMonths={1}
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
        await screen.findByTestId('plan-change-options');
        clickOption(quarterly);
        expect(screen.getByTestId('plan-change-courtesy-warning').textContent).toBe(
            'Perdés 1 mes de regalo; podés seguir en mensual y conservarlo.'
        );
    });
    it.each([
        [
            'SUCCESSION_IN_PROGRESS',
            'Terminá o cancelá el pago en Mercado Pago que tenés abierto para cambiar de plan.'
        ],
        [
            'LAST_CHARGE_NOT_ENTERED',
            'Tu último cobro no entró. Actualizá tu tarjeta en Mercado Pago para poder cambiar de plan.'
        ],
        [
            'PREAPPROVAL_NOT_AUTHORIZED',
            'Tu último cobro no entró. Actualizá tu tarjeta en Mercado Pago para poder cambiar de plan.'
        ]
    ])('TEST:B8b:25 explains %s', async (reason, message) => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: catalog });
            if (init?.method === 'GET')
                return response({
                    success: true,
                    data: { status: 'ACTIVE', billingOptionId: currentId }
                });
            return response(
                {
                    success: false,
                    error: { code: 'CONFLICT', message: 'Rejected', details: { reason } }
                },
                409
            );
        });
        await choose(higherId);
        await waitFor(() =>
            expect(screen.getByTestId('plan-change-result').textContent).toBe(message)
        );
    });
    it('posts the selected option and shows the client-local downgrade date', async () => {
        await choose(lowerId);
        await waitFor(() =>
            expect(screen.getByTestId('plan-change-result')).toHaveTextContent(
                '5 de diciembre de 2026'
            )
        );
        const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
        expect(post?.[0]).toContain(
            `/api/v1/protected/billing-subscription/${subscriptionId}/plan-change`
        );
        expect(JSON.parse(post?.[1]?.body as string)).toEqual({
            billingOptionId: lowerId,
            payerEmail: 'declared@example.test'
        });
    });
    it('redirects a succession to the checkout returned by the route', async () => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: catalog });
            if (init?.method === 'GET')
                return response({
                    success: true,
                    data: { status: 'ACTIVE', billingOptionId: currentId }
                });
            return response({
                success: true,
                data: {
                    outcome: 'SUCCESSION',
                    subscriptionId: '123e4567-e89b-42d3-a456-426614174099',
                    checkoutUrl: 'https://payments-fake.invalid/checkout/successor',
                    firstChargeAt: '2026-12-05T03:00:00.000Z',
                    creditDays: 10
                }
            });
        });
        await choose(higherId);
        await waitFor(() =>
            expect(assigned).toHaveBeenCalledWith(
                'https://payments-fake.invalid/checkout/successor'
            )
        );
    });
    it('shows the reason from error.details.reason for a 409 grace rejection', async () => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: catalog });
            if (init?.method === 'GET')
                return response({
                    success: true,
                    data: { status: 'ACTIVE', billingOptionId: currentId }
                });
            return response(
                {
                    success: false,
                    error: {
                        code: 'CONFLICT',
                        message: 'Rejected',
                        details: { reason: 'GRACE_PERIOD' }
                    }
                },
                409
            );
        });
        await choose(higherId);
        await waitFor(() =>
            expect(screen.getByTestId('plan-change-result')).toHaveTextContent(
                'Tenés un pago pendiente'
            )
        );
    });
    it.each([
        [
            'CYCLE_END_PENDING',
            'La fecha del próximo cobro todavía se está confirmando. Intentá cambiar de plan más tarde.'
        ],
        [
            'SCHEDULED_CHANGE_DUE',
            'Tu cambio de plan programado ya está en marcha. Cuando termine vas a poder elegir otro.'
        ]
    ])('shows the %s copy for a 409 rejection', async (reason, copy) => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: catalog });
            if (init?.method === 'GET')
                return response({
                    success: true,
                    data: { status: 'ACTIVE', billingOptionId: currentId }
                });
            return response(
                {
                    success: false,
                    error: {
                        code: 'CONFLICT',
                        message: 'Plan change rejected',
                        details: { reason }
                    }
                },
                409
            );
        });
        await choose(higherId);
        await waitFor(() =>
            expect(screen.getByTestId('plan-change-result')).toHaveTextContent(copy)
        );
    });
    it('shows the localized provider rejection when creation was not applied', async () => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: catalog });
            if (init?.method === 'GET')
                return response({
                    success: true,
                    data: { status: 'ACTIVE', billingOptionId: currentId }
                });
            return response(
                {
                    success: false,
                    error: {
                        code: 'PROVIDER_ERROR',
                        reason: 'CREATION_NOT_APPLIED',
                        message: 'Payment provider did not apply the requested authorization',
                        details: { reason: 'CREATION_NOT_APPLIED' }
                    }
                },
                502
            );
        });
        await choose(higherId);
        await waitFor(() =>
            expect(screen.getByTestId('plan-change-result')).toHaveTextContent(
                'Mercado Pago no pudo aplicar el cambio. Tu plan actual sigue vigente.'
            )
        );
        expect(assigned).not.toHaveBeenCalled();
    });
    it('shows a useful error when the plan-change POST returns 500', async () => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: catalog });
            if (init?.method === 'GET')
                return response({
                    success: true,
                    data: { status: 'ACTIVE', billingOptionId: currentId }
                });
            return response(
                { success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal error' } },
                500
            );
        });
        await choose(lowerId);
        await waitFor(() =>
            expect(screen.getByTestId('plan-change-result')).toHaveTextContent(
                'No pudimos cambiar el plan. Intentá de nuevo.'
            )
        );
        expect(assigned).not.toHaveBeenCalled();
    });
    it('shows the client-local available date from a 409 change-window rejection', async () => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: catalog });
            if (init?.method === 'GET')
                return response({
                    success: true,
                    data: { status: 'ACTIVE', billingOptionId: currentId }
                });
            return response(
                {
                    success: false,
                    error: {
                        code: 'CONFLICT',
                        message: 'Rejected',
                        details: {
                            reason: 'CHANGE_WINDOW_TOO_SHORT',
                            availableFrom: '2026-12-05T03:00:00.000Z'
                        }
                    }
                },
                409
            );
        });
        await choose(higherId);
        await waitFor(() =>
            expect(screen.getByTestId('plan-change-result')).toHaveTextContent(
                '5 de diciembre de 2026'
            )
        );
    });
});

describe('HOS-2218 PlanChangeOffer payer email', () => {
    async function openConfirm() {
        render(
            <PlanChangeOffer
                subscriptionId={subscriptionId}
                vertical="accommodation"
                locale="es"
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
        await screen.findByTestId('plan-change-options');
        clickOption(higherId);
        return screen.getByTestId('plan-change-payer-email') as HTMLInputElement;
    }

    it('prefills the declared payer email and sends the edited one', async () => {
        const email = await openConfirm();
        expect(email.value).toBe('declared@example.test');
        fireEvent.change(email, { target: { value: ' edited@example.test ' } });
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio' }));
        await waitFor(() =>
            expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true)
        );
        const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
        expect(JSON.parse(post?.[1]?.body as string)).toEqual({
            billingOptionId: higherId,
            payerEmail: 'edited@example.test'
        });
    });

    it('HOS-3021 warns about a `+` in the payer email without blocking the change', async () => {
        const email = await openConfirm();
        expect(screen.queryByTestId('plan-change-payer-email-plus-warning')).toBeNull();
        fireEvent.change(email, { target: { value: 'name+tag@gmail.com' } });
        expect(screen.getByTestId('plan-change-payer-email-plus-warning')).toHaveTextContent(
            'Mercado Pago no acepta emails con «+»'
        );
        expect(email.getAttribute('aria-describedby')?.split(/\s+/)).toContain(
            screen.getByTestId('plan-change-payer-email-plus-warning').parentElement?.id
        );
        expect(screen.getByRole('button', { name: 'Confirmar cambio' })).not.toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio' }));
        await waitFor(() =>
            expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true)
        );
        fireEvent.change(email, { target: { value: 'name@gmail.com' } });
        expect(screen.queryByTestId('plan-change-payer-email-plus-warning')).toBeNull();
    });

    it('does not post without a valid payer email', async () => {
        const email = await openConfirm();
        fireEvent.change(email, { target: { value: 'not-an-email' } });
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio' }));
        expect(await screen.findByTestId('plan-change-payer-email-error')).toHaveTextContent(
            'Ingresá un correo válido.'
        );
        expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    });
    it('HOS-2599 toggles data-expanded and renders one choose button per offered plan', async () => {
        render(
            <PlanChangeOffer
                subscriptionId={subscriptionId}
                vertical="accommodation"
                locale="es"
            />
        );
        const root = await screen.findByTestId('plan-change-offer');
        expect(root.querySelector('[data-expanded]')).toBeNull();
        fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
        const list = await screen.findByTestId('plan-change-options');
        expect(root.querySelector('[data-expanded="true"]')).toContainElement(list);
        const buttons = within(list).getAllByRole('button');
        expect(buttons.length).toBeGreaterThan(0);
        for (const button of buttons) {
            expect(button).toHaveAttribute('data-billing-option-id');
        }
    });

    it('HOS-2599 labels the payer email through the kit Field', async () => {
        render(
            <PlanChangeOffer
                subscriptionId={subscriptionId}
                vertical="accommodation"
                locale="es"
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
        await screen.findByTestId('plan-change-options');
        clickOption(higherId);
        const email = screen.getByTestId('plan-change-payer-email');
        const label = document.querySelector(`label[for="${email.id}"]`);
        expect(label).not.toBeNull();
        expect(email.getAttribute('aria-describedby')).toContain('-hint');
    });
});

describe('HOS-2713 PlanChangeOffer plan cards', () => {
    async function open() {
        render(
            <PlanChangeOffer
                subscriptionId={subscriptionId}
                vertical="accommodation"
                locale="es"
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
        return screen.findByTestId('plan-change-options');
    }
    const cardOf = (list: HTMLElement, slug: string) =>
        list.querySelector(`[data-plan-slug="${slug}"]`) as HTMLElement;

    it('offers a Mensual / Anual selector that starts on the period of the current plan', async () => {
        await open();
        const tabs = screen.getAllByRole('tab');
        expect(tabs.map((tab) => tab.textContent)).toEqual(['Mensual', 'Anual']);
        expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    });

    it('shows one card per plan with the price of the selected period', async () => {
        const list = await open();
        const cards = within(list).getAllByTestId('plan-change-card');
        expect(cards.map((card) => card.getAttribute('data-plan-slug'))).toEqual([
            'owner-basico',
            'owner-pro'
        ]);
        expect(cardOf(list, 'owner-pro')).toHaveTextContent(/Pro/u);
        expect(cardOf(list, 'owner-pro')).toHaveTextContent(/3[.]500,50\s*por mes/u);
        fireEvent.click(screen.getByRole('tab', { name: 'Anual' }));
        const annual = await screen.findByTestId('plan-change-options');
        // Only Pro is sold per year in the fixture; its card now carries the annual price.
        expect(within(annual).getAllByTestId('plan-change-card')).toHaveLength(1);
        expect(cardOf(annual, 'owner-pro')).toHaveTextContent(/35[.]000\s*por año/u);
    });

    it('lists what each plan includes from the catalog: entitlements and limits', async () => {
        const list = await open();
        const pro = cardOf(list, 'owner-pro');
        expect(pro).toHaveTextContent('Alojamientos publicados: 5');
        expect(pro).toHaveTextContent('Fotos por alojamiento: 30');
        expect(pro).toHaveTextContent('Publicar alojamientos');
        expect(pro).toHaveTextContent('Editar información del alojamiento');
        const basico = cardOf(list, 'owner-basico');
        expect(basico).toHaveTextContent('Alojamientos publicados: 1');
        expect(basico).not.toHaveTextContent('Fotos por alojamiento');
    });

    it('marks the current plan and gives it no choose button', async () => {
        const list = await open();
        const basico = cardOf(list, 'owner-basico');
        expect(basico).toHaveAttribute('data-current', 'true');
        expect(basico).toHaveTextContent('Plan actual');
        expect(within(basico).queryByRole('button')).toBeNull();
        expect(within(cardOf(list, 'owner-pro')).getByRole('button')).toHaveAttribute(
            'data-billing-option-id',
            higherId
        );
    });

    it('offers the current plan in another period as a billing-period change (HOS-2727)', async () => {
        const withAnnual = structuredClone(catalog);
        withAnnual.plans[0].billingOptions.push({
            id: annualBasicoId,
            cycle: 'annual',
            amount: 2500000,
            currency: 'ARS'
        });
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: withAnnual });
            return init?.method === 'GET'
                ? response({
                      success: true,
                      data: { status: 'ACTIVE', billingOptionId: currentId }
                  })
                : response({ success: true, data: {} });
        });
        const list = await open();
        // Current period: current plan has no button, the other plan says «Cambiar a este plan».
        expect(within(cardOf(list, 'owner-basico')).queryByRole('button')).toBeNull();
        expect(
            within(cardOf(list, 'owner-pro')).getByRole('button', { name: /Cambiar al plan Pro/u })
        ).toHaveTextContent('Cambiar a este plan');
        fireEvent.click(screen.getByRole('tab', { name: 'Anual' }));
        const annual = await screen.findByTestId('plan-change-options');
        const basico = cardOf(annual, 'owner-basico');
        expect(basico).not.toHaveAttribute('data-current');
        expect(basico).not.toHaveTextContent('Plan actual');
        expect(basico).toHaveTextContent('Tu plan actual, cobrado mensualmente');
        expect(within(basico).getByRole('button')).toHaveTextContent('Cambiar período de cobro');
        expect(within(cardOf(annual, 'owner-pro')).getByRole('button')).toHaveTextContent(
            'Cambiar a este plan'
        );
        fireEvent.click(within(basico).getByRole('button'));
        expect(await screen.findByTestId('plan-change-period-notice')).toHaveTextContent(
            'Vas a pagar tu plan Básico anualmente'
        );
    });

    it('does not mention a period change when the plan changes (HOS-2727)', async () => {
        const list = await open();
        fireEvent.click(within(cardOf(list, 'owner-pro')).getByRole('button'));
        await screen.findByText('Así funciona el cambio');
        expect(screen.queryByTestId('plan-change-period-notice')).toBeNull();
    });

    it('moves the extra inclusions behind a disclosure so the price and button stay up front', async () => {
        const manyEntitlements = structuredClone(catalog);
        manyEntitlements.plans[1].entitlements = [
            'publish_accommodations',
            'edit_accommodation_info',
            'publish_venue',
            'edit_venue_info'
        ];
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: manyEntitlements });
            return init?.method === 'GET'
                ? response({
                      success: true,
                      data: { status: 'ACTIVE', billingOptionId: currentId }
                  })
                : response({ success: true, data: {} });
        });
        const list = await open();
        const pro = cardOf(list, 'owner-pro');
        // 2 limits + 4 entitlements = 6 items, 5 shown, 1 behind «Ver todo lo que incluye (1 más)».
        expect(pro.querySelector('details')).not.toBeNull();
        expect(pro).toHaveTextContent('Ver todo lo que incluye (1 más)');
    });

    it('keeps the confirmation step on the full plan, period and price line', async () => {
        const list = await open();
        fireEvent.click(within(cardOf(list, 'owner-pro')).getByRole('button'));
        expect(screen.getByText(/Profesional · por mes · \$\s*3[.]500,50/u)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Confirmar cambio' })).toBeInTheDocument();
    });

    it('shows the error state, not an empty tablist, when the catalog sells nothing', async () => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes('/api/v1/public/plan-catalog'))
                return response({ success: true, data: { ...catalog, plans: [] } });
            return init?.method === 'GET'
                ? response({
                      success: true,
                      data: { status: 'ACTIVE', billingOptionId: currentId }
                  })
                : response({ success: true, data: {} });
        });
        render(
            <PlanChangeOffer
                subscriptionId={subscriptionId}
                vertical="accommodation"
                locale="es"
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de plan' }));
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(screen.queryByRole('tablist')).toBeNull();
    });
});
