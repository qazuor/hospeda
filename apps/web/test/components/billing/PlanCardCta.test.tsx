import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanCardCta } from '@/components/billing/PlanCardCta.client';
import { resetPricingSituationCacheForTests } from '@/lib/billing/pricing-situation';

const pricingSituation = vi.hoisted(() => vi.fn());
const listingNotices = vi.hoisted(() => vi.fn());
const listMine = vi.hoisted(() => vi.fn());
const readSubscription = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/endpoints-protected', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/api/endpoints-protected')>();
    return {
        ...actual,
        billingSubscriptionApi: {
            ...actual.billingSubscriptionApi,
            pricingSituation,
            listMine,
            read: readSubscription
        },
        publishApi: { listingNotices }
    };
});
beforeEach(() => {
    vi.clearAllMocks();
    resetPricingSituationCacheForTests();
    readSubscription.mockResolvedValue({
        ok: true,
        data: { declaredPayerEmail: 'declared@example.test' }
    });
});

/** HOS-2218: the confirm step waits for the declared payer email to prefill. */
async function confirmWithDeclaredEmail() {
    const email = (await screen.findByTestId(
        'pricing-plan-change-payer-email'
    )) as HTMLInputElement;
    await waitFor(() => expect(email.value).toBe('declared@example.test'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio' }));
}
afterEach(() => vi.unstubAllGlobals());

const componentSource = readFileSync(
    resolve(__dirname, '../../../src/components/billing/PlanCardCta.client.tsx'),
    'utf8'
);
const cssSource = readFileSync(
    resolve(__dirname, '../../../src/components/billing/PlanCardCta.module.css'),
    'utf8'
);

describe('PlanCardCta', () => {
    it('TEST:B8b:25 explains an open checkout in pricing instead of rendering a plan-change action', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'ACTIVE',
                planVersionId: 'v1',
                billingOptionId: 'm1'
            }
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        promo: null,
                        succession: { checkoutOpen: true },
                        paymentMethod: 'CARD'
                    }
                ]
            }
        });
        render(
            <PlanCardCta
                locale="es"
                vertical="accommodation"
                planVersionId="v2"
                billingOptions={{ monthly: 'm2', annual: null }}
            />
        );
        expect(await screen.findByTestId('pricing-plan-change-checkout')).toHaveTextContent(
            'Terminá o cancelá el pago en Mercado Pago que tenés abierto para cambiar de plan.'
        );
        expect(screen.getByTestId('pricing-card-cta').querySelectorAll('button')).toHaveLength(0);
    });
    it('TEST:B8b:25 shows promo loss in the pricing confirmation', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'ACTIVE',
                planVersionId: 'v1',
                billingOptionId: 'm1'
            }
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        promo: { endsAt: null },
                        succession: null,
                        paymentMethod: 'CARD'
                    }
                ]
            }
        });
        render(
            <PlanCardCta
                locale="es"
                vertical="accommodation"
                planVersionId="v2"
                billingOptions={{ monthly: 'm2', annual: null }}
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: /Cambiar a este plan/ }));
        expect(screen.getByTestId('pricing-plan-change-promo-warning').textContent).toBe(
            'Si cambiás de plan, perdés tu promo: el importe nuevo no lleva el descuento y el código no se puede volver a canjear.'
        );
    });
    it('previews the change over the ACTIVE subscription, not an unfinished one listed first', async () => {
        const row = { vertical: 'accommodation', promo: null, succession: null };
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'ACTIVE',
                planVersionId: 'v1',
                billingOptionId: 'm1'
            }
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        ...row,
                        id: 'pending',
                        status: 'PENDING_AUTHORIZATION',
                        paymentMethod: 'CARD'
                    },
                    { ...row, id: 'active', status: 'ACTIVE', paymentMethod: 'CARD' }
                ]
            }
        });
        const fetchMock = vi
            .fn()
            .mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
        vi.stubGlobal('fetch', fetchMock);
        render(
            <PlanCardCta
                locale="es"
                vertical="accommodation"
                planVersionId="v2"
                billingOptions={{ monthly: 'm2', annual: null }}
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: /Cambiar a este plan/ }));
        await waitFor(() => {
            const previews = fetchMock.mock.calls
                .map(([url]) => String(url))
                .filter((url) => url.includes('/plan-change-preview'));
            expect(previews).toEqual([
                expect.stringContaining('/billing-subscription/active/plan-change-preview')
            ]);
        });
    });
    it('TEST:B8b:25 discloses deferred courtesy before a nonmonthly pricing change', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'ACTIVE',
                planVersionId: 'v1',
                billingOptionId: 'm1'
            }
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        promo: null,
                        succession: null,
                        paymentMethod: 'CARD'
                    }
                ],
                deferredCourtesies: [{ vertical: 'accommodation', balanceMonths: 2 }]
            }
        });
        render(
            <PlanCardCta
                locale="es"
                vertical="accommodation"
                planVersionId="v2"
                billingOptions={{ monthly: 'm2', annual: 'a2' }}
            />
        );
        fireEvent.click(
            await screen.findByRole('button', { name: /Cambiar a este plan · por año/ })
        );
        expect(screen.getByTestId('pricing-plan-change-courtesy-warning').textContent).toBe(
            'Perdés 2 meses de regalo; podés seguir en mensual y conservarlos.'
        );
    });
    it.each([
        { liveCourtesyMonths: 3, deferredBalanceMonths: 0, total: 3 },
        { liveCourtesyMonths: 3, deferredBalanceMonths: 2, total: 5 }
    ])('TEST:B8b:25 includes $liveCourtesyMonths live and $deferredBalanceMonths deferred courtesy months once in pricing', async ({
        liveCourtesyMonths,
        deferredBalanceMonths,
        total
    }) => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'ACTIVE',
                planVersionId: 'v1',
                billingOptionId: 'm1'
            }
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        promo: null,
                        succession: null,
                        paymentMethod: 'CARD',
                        liveCourtesyMonths
                    }
                ],
                deferredCourtesies: deferredBalanceMonths
                    ? [{ vertical: 'accommodation', balanceMonths: deferredBalanceMonths }]
                    : []
            }
        });
        render(
            <PlanCardCta
                locale="es"
                vertical="accommodation"
                planVersionId="v2"
                billingOptions={{ monthly: 'm2', annual: 'a2' }}
            />
        );
        fireEvent.click(
            await screen.findByRole('button', { name: /Cambiar a este plan · por año/ })
        );
        expect(screen.getByTestId('pricing-plan-change-courtesy-warning').textContent).toBe(
            `Perdés ${total} meses de regalo; podés seguir en mensual y conservarlos.`
        );
    });
    it('TEST:B8b:25 explains the paused pricing state', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'PAUSED',
                planVersionId: 'v1',
                billingOptionId: 'm1'
            }
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        vertical: 'accommodation',
                        status: 'PAUSED',
                        promo: null,
                        succession: null,
                        paymentMethod: 'CARD'
                    }
                ],
                deferredCourtesies: []
            }
        });
        render(
            <PlanCardCta
                locale="es"
                vertical="accommodation"
                planVersionId="v1"
                billingOptions={{ monthly: 'm1', annual: null }}
            />
        );
        expect(await screen.findByTestId('pricing-plan-change-paused')).toHaveTextContent(
            'Reanudá tu suscripción para cambiar de plan.'
        );
    });
    it.each([
        [
            'a free plan',
            { reason: 'COURTESY', planChangeFrom: '2099-03-16T15:00:00.000Z' },
            'CARD',
            'Tu plan está bonificado. Podés cambiarlo desde el 16 de marzo de 2099.'
        ],
        [
            'a free plan without a known date',
            { reason: 'COURTESY', planChangeFrom: null },
            'CARD',
            'Tu plan está bonificado. Vas a poder cambiarlo cuando termine la bonificación.'
        ],
        [
            'a free plan whose date is gone',
            { reason: 'COURTESY', planChangeFrom: '2020-03-16T15:00:00.000Z' },
            'CARD',
            'Tu plan está bonificado. Vas a poder cambiarlo cuando termine la bonificación.'
        ],
        ['a free plan paid by hand', { reason: 'COURTESY', planChangeFrom: null }, 'MANUAL', null],
        [
            'a pause the owner asked for',
            { reason: 'CUSTOMER_REQUEST' },
            'CARD',
            'Reanudá tu suscripción para cambiar de plan.'
        ],
        ['an unknown cause', undefined, 'CARD', 'Reanudá tu suscripción para cambiar de plan.']
    ])('HOS-4115 on %s, once the cause is read', async (_case, cause, paymentMethod, text) => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'PAUSED',
                planVersionId: 'v1',
                billingOptionId: 'm1'
            }
        });
        let answer: (value: unknown) => void = () => undefined;
        listMine.mockReturnValue(
            new Promise((resolve) => {
                answer = resolve;
            })
        );
        render(
            <PlanCardCta
                locale="es"
                vertical="venue"
                planVersionId="v1"
                billingOptions={{ monthly: 'm1', annual: null }}
            />
        );
        await waitFor(() => expect(listMine).toHaveBeenCalled());
        expect(screen.queryByTestId('pricing-plan-change-paused')).toBeNull();

        const paused = {
            id: 's1',
            vertical: 'venue',
            status: 'PAUSED',
            paymentMethod,
            pause: cause && { expectedEndAt: '2099-03-15T15:00:00.000Z', ...cause }
        };
        await act(async () =>
            answer(
                cause
                    ? { ok: true, data: { subscriptions: [paused], deferredCourtesies: [] } }
                    : { ok: false, error: { status: 500 } }
            )
        );

        expect(screen.queryByTestId('pricing-plan-change-paused')?.textContent ?? null).toBe(text);
        expect(screen.queryByRole('button')).toBeNull();
    });
    it('TEST:B8b:14 posts the selected ACTIVE pricing option to the protected route', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'ACTIVE',
                planVersionId: 'v1',
                billingOptionId: 'm1'
            }
        });
        const subscriptionId = '123e4567-e89b-42d3-a456-426614174000';
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [{ id: subscriptionId, vertical: 'accommodation', status: 'ACTIVE' }]
            }
        });
        const fetchMock = vi.fn().mockResolvedValue({
            ok: false,
            status: 409,
            json: async () => ({
                success: false,
                error: {
                    code: 'CONFLICT',
                    message: 'Rejected',
                    details: { reason: 'GRACE_PERIOD' }
                }
            })
        });
        vi.stubGlobal('fetch', fetchMock);
        render(
            <PlanCardCta
                commonPlanVersionIds={['v1', 'v2']}
                locale="es"
                vertical="accommodation"
                planVersionId="v2"
                billingOptions={{ monthly: 'm2', annual: null }}
            />
        );
        await waitFor(() =>
            expect(screen.getByTestId('pricing-card-cta').textContent).toBe(
                'Cambiar a este plan · por mes'
            )
        );
        fireEvent.click(await screen.findByRole('button', { name: /Cambiar a este plan/ }));
        await confirmWithDeclaredEmail();
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        // The confirmation reads the preview (GET) first; the change itself is the only POST.
        const posts = (fetchMock.mock.calls as [string, RequestInit][]).filter(
            ([, request]) => request.method === 'POST'
        );
        expect(posts).toHaveLength(1);
        const [url, init] = posts[0] as [string, RequestInit];
        expect(url).toContain(
            `/api/v1/protected/billing-subscription/${subscriptionId}/plan-change`
        );
        expect(JSON.parse(init.body as string)).toEqual({
            billingOptionId: 'm2',
            payerEmail: 'declared@example.test',
            keepSelection: {}
        });
    });
    it('HOS-3021 warns about a `+` in the pricing payer email field', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'ACTIVE',
                planVersionId: 'v1',
                billingOptionId: 'm1'
            }
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        id: '123e4567-e89b-42d3-a456-426614174000',
                        vertical: 'accommodation',
                        status: 'ACTIVE'
                    }
                ]
            }
        });
        render(
            <PlanCardCta
                commonPlanVersionIds={['v1', 'v2']}
                locale="es"
                vertical="accommodation"
                planVersionId="v2"
                billingOptions={{ monthly: 'm2', annual: null }}
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: /Cambiar a este plan/ }));
        const email = (await screen.findByTestId(
            'pricing-plan-change-payer-email'
        )) as HTMLInputElement;
        await waitFor(() => expect(email.value).toBe('declared@example.test'));
        expect(screen.queryByTestId('pricing-plan-change-payer-email-plus-warning')).toBeNull();
        fireEvent.change(email, { target: { value: 'name+tag@gmail.com' } });
        expect(
            screen.getByTestId('pricing-plan-change-payer-email-plus-warning')
        ).toHaveTextContent('Mercado Pago no acepta emails con «+»');
        expect(email.getAttribute('aria-describedby')?.split(/\s+/)).toContain(
            screen.getByTestId('pricing-plan-change-payer-email-plus-warning').parentElement?.id
        );
        expect(screen.getByRole('button', { name: 'Confirmar cambio' })).not.toBeDisabled();
    });

    it('TEST:B8b:14 follows the SUCCESSION checkout URL from the pricing card', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'ACTIVE',
                planVersionId: 'v1',
                billingOptionId: 'm1'
            }
        });
        const subscriptionId = '123e4567-e89b-42d3-a456-426614174000';
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [{ id: subscriptionId, vertical: 'accommodation', status: 'ACTIVE' }]
            }
        });
        const assigned = vi.fn();
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: { pathname: '/es/planes/anfitriones/precios/', assign: assigned }
        });
        const checkoutUrl = 'https://payments-fake.invalid/checkout/pricing-successor';
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                success: true,
                data: {
                    outcome: 'SUCCESSION',
                    subscriptionId: '123e4567-e89b-42d3-a456-426614174099',
                    checkoutUrl,
                    firstChargeAt: '2026-12-05T03:00:00.000Z',
                    creditDays: 10
                }
            })
        });
        vi.stubGlobal('fetch', fetchMock);
        render(
            <PlanCardCta
                commonPlanVersionIds={['v1', 'v2']}
                locale="es"
                vertical="accommodation"
                planVersionId="v2"
                billingOptions={{ monthly: 'm2', annual: null }}
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: /Cambiar a este plan/ }));
        await confirmWithDeclaredEmail();
        await waitFor(() => expect(assigned).toHaveBeenCalledWith(checkoutUrl));
        expect(
            (fetchMock.mock.calls as [string, RequestInit][]).filter(
                ([, request]) => request.method === 'POST'
            )
        ).toHaveLength(1);
    });
    it('TEST:1758:4 renders checkout links with stacked button styles', () => {
        expect(componentSource).toMatch(
            /<LinkButton\s+key=\{cycle\}[\s\S]*?variant="accent"\s+fullWidth/
        );
        expect(cssSource).not.toContain('text-decoration: underline');
        expect(cssSource).toContain('min-height: 44px;');
        expect(cssSource).toContain(':focus-visible');
        expect(cssSource).toContain('flex-direction: column;');
        expect(cssSource).toContain('width: 100%;');
    });
    it('TEST:1735:14 labels only the anchored option as payment continuation', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'SUBSCRIBED',
                status: 'PENDING_AUTHORIZATION',
                planVersionId: 'v1',
                billingOptionId: 'a1'
            }
        });
        render(
            <PlanCardCta
                locale="es"
                vertical="accommodation"
                planVersionId="v1"
                billingOptions={{ monthly: 'm1', annual: 'a1' }}
            />
        );
        expect(
            await screen.findByRole('link', { name: 'Suscribirme con pago mensual' })
        ).toHaveAttribute('href', '/es/suscriptores/checkout/?opcion=m1');
        expect(screen.getByRole('link', { name: 'Continuar el pago' })).toHaveAttribute(
            'href',
            '/es/suscriptores/checkout/?opcion=a1'
        );
    });
    it('renders exact monthly and annual checkout links from the shared situation read', async () => {
        pricingSituation.mockResolvedValue({ ok: true, data: { situation: 'CHECKOUT' } });
        render(
            <PlanCardCta
                locale="es"
                vertical="accommodation"
                planVersionId="v1"
                billingOptions={{ monthly: 'm1', annual: 'a1' }}
            />
        );
        const root = await screen.findByTestId('pricing-card-cta');
        expect(root).toHaveAttribute('data-kind', 'checkout');
        expect(root).toHaveAttribute('data-loaded', 'true');
        expect(screen.getByRole('link', { name: 'Suscribirme con pago mensual' })).toHaveAttribute(
            'href',
            '/es/suscriptores/checkout/?opcion=m1'
        );
        expect(screen.getByRole('link', { name: 'Suscribirme con pago anual' })).toHaveAttribute(
            'href',
            '/es/suscriptores/checkout/?opcion=a1'
        );
        expect(
            screen.getByRole('link', { name: 'Suscribirme con pago mensual' }).className
        ).toBeTruthy();
        expect(
            screen.getByRole('link', { name: 'Suscribirme con pago anual' }).className
        ).toBeTruthy();
    });
    it('shares one request across two cards in the same vertical', async () => {
        pricingSituation.mockResolvedValue({ ok: true, data: { situation: 'CHECKOUT' } });
        render(
            <>
                <PlanCardCta
                    locale="es"
                    vertical="accommodation"
                    planVersionId="v1"
                    billingOptions={{ monthly: 'm1', annual: null }}
                />
                <PlanCardCta
                    locale="es"
                    vertical="accommodation"
                    planVersionId="v2"
                    billingOptions={{ monthly: 'm2', annual: null }}
                />
            </>
        );
        expect(await screen.findAllByTestId('pricing-card-cta')).toHaveLength(2);
        expect(pricingSituation).toHaveBeenCalledTimes(1);
    });
    it('HOS-1977 shows the republish CTA for FIRST_USE with a billing-unpublished listing', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: { situation: 'FIRST_USE', trialDays: 30 }
        });
        listingNotices.mockResolvedValue({
            ok: true,
            data: {
                trialRunning: false,
                items: [
                    {
                        listingId: 'l1',
                        publicationStatus: 'UNPUBLISHED_BY_BILLING',
                        notices: [],
                        recurringAddons: 0
                    }
                ]
            }
        });
        render(
            <PlanCardCta
                locale="es"
                vertical="accommodation"
                planVersionId="v1"
                billingOptions={{ monthly: 'm1', annual: null }}
            />
        );
        expect(
            await screen.findByRole('link', { name: 'Publicar de nuevo desde Mi cuenta' })
        ).toHaveAttribute('href', '/es/mi-cuenta/propiedades/');
    });
    it('HOS-1977 shows nothing for FIRST_USE when no listing is billing-unpublished', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: { situation: 'FIRST_USE', trialDays: 30 }
        });
        listingNotices.mockResolvedValue({ ok: true, data: { trialRunning: false, items: [] } });
        render(
            <PlanCardCta
                locale="es"
                vertical="accommodation"
                planVersionId="v1"
                billingOptions={{ monthly: 'm1', annual: null }}
            />
        );
        await screen.findByTestId('pricing-card-cta');
        await vi.waitFor(() =>
            expect(screen.getByTestId('pricing-card-cta')).toHaveAttribute('data-loaded', 'true')
        );
        expect(screen.getByTestId('pricing-card-cta')).toHaveAttribute('data-kind', 'none');
    });
    it('HOS-1977 keeps the primary CTA and drops a rejected extra read from the cache', async () => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: { situation: 'FIRST_USE', trialDays: 30 }
        });
        listingNotices.mockRejectedValueOnce(new Error('network'));
        const props = {
            locale: 'es',
            vertical: 'accommodation',
            planVersionId: 'v1',
            billingOptions: { monthly: 'm1', annual: null }
        } as const;
        const first = render(<PlanCardCta {...props} />);
        await vi.waitFor(() =>
            expect(screen.getByTestId('pricing-card-cta')).toHaveAttribute('data-loaded', 'true')
        );
        await vi.waitFor(() => expect(listingNotices).toHaveBeenCalledTimes(1));
        expect(screen.getByTestId('pricing-card-cta')).toHaveAttribute('data-kind', 'none');
        first.unmount();

        listingNotices.mockResolvedValue({
            ok: true,
            data: {
                trialRunning: false,
                items: [
                    {
                        listingId: 'l1',
                        publicationStatus: 'UNPUBLISHED_BY_BILLING',
                        notices: [],
                        recurringAddons: 0
                    }
                ]
            }
        });
        render(<PlanCardCta {...props} />);
        expect(
            await screen.findByRole('link', { name: 'Publicar de nuevo desde Mi cuenta' })
        ).toBeInTheDocument();
        expect(listingNotices).toHaveBeenCalledTimes(2);
    });
    it.each([
        'venue',
        'experience'
    ] as const)('HOS-1998 shows the republish CTA on the %s plans page', async (vertical) => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: { situation: 'FIRST_USE', trialDays: 30 }
        });
        listingNotices.mockResolvedValue({
            ok: true,
            data: {
                trialRunning: false,
                items: [
                    {
                        listingId: 'l1',
                        publicationStatus: 'UNPUBLISHED_BY_BILLING',
                        notices: [],
                        recurringAddons: 0
                    }
                ]
            }
        });
        render(
            <PlanCardCta
                locale="es"
                vertical={vertical}
                planVersionId="v1"
                billingOptions={{ monthly: 'm1', annual: null }}
            />
        );
        expect(
            await screen.findByRole('link', { name: 'Publicar de nuevo desde Mi cuenta' })
        ).toHaveAttribute('href', '/es/mi-cuenta/comercio/');
        expect(listingNotices).toHaveBeenCalledWith(expect.objectContaining({ vertical }));
    });

    describe('HOS-2665 a plan held through a permanent grant', () => {
        const granted = {
            ok: true,
            data: {
                situation: 'GRANTED',
                planId: 'plan-vip',
                planVersionId: 'floor-vip',
                planName: 'Turista VIP',
                since: '2026-11-01T10:00:00.000Z'
            }
        } as const;

        it('shows the granted card as current with no checkout, management or plan change', async () => {
            pricingSituation.mockResolvedValue(granted);
            render(
                <PlanCardCta
                    locale="es"
                    vertical="tourist"
                    planId="plan-vip"
                    planVersionId="current-vip"
                    planName="Turista VIP"
                    billingOptions={{ monthly: 'm-vip', annual: 'a-vip' }}
                />
            );

            const root = screen.getByTestId('pricing-card-cta');
            await waitFor(() => expect(root).toHaveAttribute('data-kind', 'granted'));
            expect(screen.getByText('Tu plan actual')).toBeInTheDocument();
            expect(screen.getByTestId('pricing-plan-granted')).toHaveTextContent(
                'Plan cedido, sin vencimiento'
            );
            expect(root.querySelectorAll('a, button')).toHaveLength(0);
            expect(listMine).not.toHaveBeenCalled();
        });

        it('offers nothing on a card of another plan', async () => {
            pricingSituation.mockResolvedValue(granted);
            render(
                <PlanCardCta
                    locale="es"
                    vertical="accommodation"
                    planId="plan-pro"
                    planVersionId="current-pro"
                    billingOptions={{ monthly: 'm-pro', annual: null }}
                />
            );

            const root = screen.getByTestId('pricing-card-cta');
            await waitFor(() => expect(root).toHaveAttribute('data-loaded', 'true'));
            expect(root).toHaveAttribute('data-kind', 'none');
            expect(root.querySelectorAll('a, button')).toHaveLength(0);
        });
    });
});
