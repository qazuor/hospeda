/**
 * @file PlanCardCta.units.test.tsx
 * @description HOS-4118 (AC-14.2): the pricing card tells the owner whether the plan is enough for
 * their units, and stays the same for everybody else.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanCardCta } from '@/components/billing/PlanCardCta.client';
import { resetPricingSituationCacheForTests } from '@/lib/billing/pricing-situation';
import { unitChoice } from '../../helpers/unit-keep-fixtures';
import { commonListing, unitListing } from '../../helpers/unit-usage-fixtures';

const pricingSituation = vi.hoisted(() => vi.fn());
const listingNotices = vi.hoisted(() => vi.fn());
const listMine = vi.hoisted(() => vi.fn());
const planChangePreview = vi.hoisted(() => vi.fn());
const requestPlanChange = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/endpoints-protected', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/api/endpoints-protected')>();
    return {
        ...actual,
        billingSubscriptionApi: {
            ...actual.billingSubscriptionApi,
            pricingSituation,
            listMine,
            read: vi.fn().mockResolvedValue({ ok: false, error: { status: 500 } }),
            planChangePreview,
            requestPlanChange,
            readRememberedPayerEmail: vi.fn().mockResolvedValue({ ok: false })
        },
        publishApi: { listingNotices }
    };
});

const card = (
    version: string,
    planLimits: Record<string, number>,
    commonPlanVersionIds: readonly string[] = []
) => (
    <PlanCardCta
        locale="es"
        vertical="accommodation"
        planVersionId={version}
        planLimits={planLimits}
        commonPlanVersionIds={commonPlanVersionIds}
        billingOptions={{ monthly: `${version}-m`, annual: null }}
    />
);
const situation = (data: Record<string, unknown>) =>
    pricingSituation.mockResolvedValue({ ok: true, data });
const notices = (items: readonly unknown[]) =>
    listingNotices.mockResolvedValue({ ok: true, data: { trialRunning: true, items } });
const loaded = () =>
    waitFor(() =>
        expect(screen.getByTestId('pricing-card-cta')).toHaveAttribute('data-loaded', 'true')
    );

beforeEach(() => {
    vi.clearAllMocks();
    resetPricingSituationCacheForTests();
    planChangePreview.mockResolvedValue({ ok: false, error: { status: 500 } });
    requestPlanChange.mockResolvedValue({ ok: false, error: { status: 500 } });
});

describe('PlanCardCta for complexes and hotels', () => {
    it('on trial, labels every card with one read and says what happens with the units', async () => {
        situation({ situation: 'TRIAL', endsAt: '2026-12-01T00:00:00.000Z' });
        notices([unitListing({ loaded: 6 })]);
        render(
            <>
                {card('v1', { max_complex_units: 2 })}
                {card('v2', { max_complex_units: 8 })}
            </>
        );

        expect(await screen.findByText('No alcanza: cargaste 6 cabañas')).toBeInTheDocument();
        expect(screen.getByText('Alcanza para tus 6 cabañas')).toBeInTheDocument();
        expect(screen.getAllByTestId('unit-fit-detail').map((node) => node.textContent)).toEqual([
            'Van a quedar publicadas 2. Las otras 4 se guardan y vuelven si subís de plan.'
        ]);
        expect(listingNotices).toHaveBeenCalledTimes(1);
        // Not being enough never takes the checkout away.
        expect(screen.getAllByRole('link')).toHaveLength(2);
    });

    it('with a subscription, says it when they choose the plan', async () => {
        situation({
            situation: 'SUBSCRIBED',
            status: 'ACTIVE',
            planVersionId: 'other',
            billingOptionId: 'other-m'
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        id: 's1',
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        promo: null,
                        succession: null,
                        paymentMethod: 'CARD'
                    }
                ]
            }
        });
        notices([unitListing({ loaded: 6 })]);
        render(card('v1', {}));

        const choose = await screen.findByRole('button', { name: /Cambiar a este plan/ });
        await screen.findByText('No alcanza: cargaste 6 cabañas');
        expect(choose).toBeEnabled();
        expect(screen.queryByTestId('unit-fit-detail')).toBeNull();
        fireEvent.click(choose);

        expect(screen.getByTestId('pricing-plan-change-units')).toHaveTextContent(
            'Este plan no incluye cabañas: tu ficha no se va a mostrar.'
        );
    });

    it('without a session, asks for nothing new and shows no label', async () => {
        pricingSituation.mockResolvedValue({ ok: false, error: { status: 401 } });
        render(card('v1', { max_complex_units: 2 }));
        await loaded();

        expect(listingNotices).not.toHaveBeenCalled();
        expect(screen.queryByTestId('unit-fit')).toBeNull();
    });

    it.each([
        [
            'answers an error',
            () => listingNotices.mockResolvedValue({ ok: false, error: { status: 500 } })
        ],
        ['throws', () => listingNotices.mockRejectedValue(new Error('network'))]
    ])('keeps the checkout and shows no label when the read %s', async (_case, fail) => {
        situation({ situation: 'CHECKOUT' });
        fail();
        render(card('v1', {}));

        expect(await screen.findByRole('link')).toBeInTheDocument();
        await waitFor(() => expect(listingNotices).toHaveBeenCalled());
        expect(screen.queryByTestId('unit-fit')).toBeNull();
    });

    it('shows nothing to an owner of common listings', async () => {
        situation({ situation: 'CHECKOUT' });
        notices([commonListing()]);
        render(card('v1', { max_accommodations: 1 }));

        expect(await screen.findByRole('link')).toBeInTheDocument();
        await waitFor(() => expect(listingNotices).toHaveBeenCalled());
        expect(screen.queryByTestId('unit-fit')).toBeNull();
    });

    it('lets them choose the units there too and sends the choice', async () => {
        situation({
            situation: 'SUBSCRIBED',
            status: 'ACTIVE',
            planVersionId: 'other',
            billingOptionId: 'other-m'
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        id: '123e4567-e89b-42d3-a456-426614174099',
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        promo: null,
                        succession: null,
                        paymentMethod: 'CARD'
                    }
                ]
            }
        });
        notices([unitListing({ loaded: 3 })]);
        const choice = unitChoice({ count: 3, targetLimit: 2 });
        planChangePreview.mockResolvedValue({
            ok: true,
            data: {
                outcome: 'DOWNGRADE',
                amountMinor: 100,
                effectiveAt: '2027-03-15T15:00:00.000Z',
                listingsToUnpublish: 0,
                units: [choice]
            }
        });
        render(card('v1', { max_complex_units: 2 }));
        await screen.findByText('No alcanza: cargaste 3 cabañas');

        fireEvent.click(screen.getByRole('button', { name: /Cambiar a este plan/ }));
        fireEvent.click(await screen.findByRole('checkbox', { name: 'Cabaña 3' }));
        fireEvent.change(screen.getByTestId('pricing-plan-change-payer-email'), {
            target: { value: 'owner@example.test' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio' }));

        await waitFor(() =>
            expect(requestPlanChange).toHaveBeenCalledWith(
                expect.objectContaining({
                    keepSelection: { max_complex_units: [choice.units[2]?.id] }
                })
            )
        );
    });

    it.each([
        ['a plan version no longer on sale', [], true],
        ['a plan known to be for common listings', ['other', 'v1'], false],
        ['a common plan, towards one for complexes', ['other'], true]
    ])('with the usage and the list unread, on %s', async (_label, commonIds, waits) => {
        situation({
            situation: 'SUBSCRIBED',
            status: 'ACTIVE',
            planVersionId: 'other',
            billingOptionId: 'other-m'
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        id: '123e4567-e89b-42d3-a456-426614174099',
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        promo: null,
                        succession: null,
                        paymentMethod: 'CARD'
                    }
                ]
            }
        });
        listingNotices.mockResolvedValue({ ok: false, error: { status: 500 } });
        render(card('v1', { max_complex_units: 2 }, commonIds));

        fireEvent.click(await screen.findByRole('button', { name: /Cambiar a este plan/ }));

        const confirm = () => screen.getByRole('button', { name: 'Confirmar cambio' });
        if (waits) {
            expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
            expect(confirm()).toBeDisabled();
        } else {
            await waitFor(() => expect(planChangePreview).toHaveBeenCalled());
            await waitFor(() => expect(confirm()).toBeEnabled());
            expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
        }
        expect(requestPlanChange).not.toHaveBeenCalled();
    });

    it('too close to the next charge gives the date and nothing to confirm (HOS-4115)', async () => {
        situation({
            situation: 'SUBSCRIBED',
            status: 'ACTIVE',
            planVersionId: 'other',
            billingOptionId: 'other-m'
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        id: 's1',
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        promo: null,
                        succession: null,
                        paymentMethod: 'CARD'
                    }
                ]
            }
        });
        notices([commonListing()]);
        planChangePreview.mockResolvedValue({
            ok: true,
            data: {
                outcome: 'UNAVAILABLE',
                fromCommonPlan: true,
                availableFrom: '2027-05-01T15:00:00.000Z'
            }
        });
        render(card('v1', { max_complex_units: 2 }, ['other']));

        fireEvent.click(await screen.findByRole('button', { name: /Cambiar a este plan/ }));

        expect(await screen.findByTestId('plan-change-too-late')).toHaveTextContent(
            'Podés cambiar de plan desde el 1 de mayo de 2027.'
        );
        expect(screen.queryByTestId('plan-change-immediate')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Confirmar cambio' })).toBeNull();
        expect(screen.queryByTestId('pricing-plan-change-payer-email')).toBeNull();
    });

    it('from a common plan shows the days and the date before leaving (HOS-4115)', async () => {
        const subscriptionId = '123e4567-e89b-42d3-a456-426614174099';
        const listingId = '123e4567-e89b-42d3-a456-426614174011';
        const assign = vi.fn();
        vi.stubGlobal('location', { ...window.location, assign });
        situation({
            situation: 'SUBSCRIBED',
            status: 'ACTIVE',
            planVersionId: 'other',
            billingOptionId: 'other-m'
        });
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        id: subscriptionId,
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        promo: null,
                        succession: null,
                        paymentMethod: 'CARD'
                    }
                ]
            }
        });
        notices([commonListing()]);
        planChangePreview.mockResolvedValue({
            ok: true,
            data: {
                outcome: 'SUCCESSION',
                amountMinor: 100,
                firstChargeAt: '2027-05-01T15:00:00.000Z',
                fromCommonPlan: true,
                listings: {
                    limitKey: 'max_accommodations',
                    targetLimit: 1,
                    units: [
                        { id: listingId, name: 'Casa 1' },
                        { id: subscriptionId, name: 'Casa 2' }
                    ],
                    selected: []
                }
            }
        });
        requestPlanChange.mockResolvedValue({
            ok: true,
            data: {
                outcome: 'SUCCESSION',
                subscriptionId,
                checkoutUrl: 'https://www.mercadopago.com.ar/checkout',
                firstChargeAt: '2027-11-20T15:00:00.000Z',
                creditDays: 12,
                fromCommonPlan: true
            }
        });
        render(
            <>
                {card('v1', { max_complex_units: 2 }, ['other'])}
                <section aria-label="otra tarjeta">
                    {card('v2', { max_complex_units: 8 }, ['other'])}
                </section>
            </>
        );
        const other = within(screen.getByRole('region', { name: 'otra tarjeta' }));
        const otherChange = await other.findByRole('button', { name: /Cambiar a este plan/ });

        fireEvent.click(
            screen.getAllByRole('button', { name: /Cambiar a este plan/ })[0] as HTMLElement
        );
        expect(otherChange).toBeInTheDocument();
        expect(await screen.findByTestId('plan-change-immediate')).toBeInTheDocument();
        fireEvent.click(await screen.findByRole('checkbox', { name: 'Casa 1' }));
        fireEvent.change(screen.getByTestId('pricing-plan-change-payer-email'), {
            target: { value: 'owner@example.test' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio' }));

        expect(await screen.findByTestId('common-plan-checkout')).toHaveTextContent(
            'Te quedan 12 días a favor. El primer cobro es el 20 de noviembre de 2027.'
        );
        expect(screen.getByRole('link', { name: 'Ir a Mercado Pago' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Confirmar cambio' })).toBeNull();
        expect(requestPlanChange).toHaveBeenCalledWith(
            expect.objectContaining({ keepSelection: { max_accommodations: [listingId] } })
        );
        expect(assign).not.toHaveBeenCalled();
        // With a checkout waiting, the other card says so instead of offering a second change.
        expect(other.queryByRole('button', { name: /Cambiar a este plan/ })).toBeNull();
        expect(screen.getAllByTestId('pricing-plan-change-checkout')).toHaveLength(1);
        expect(other.getByTestId('pricing-plan-change-checkout')).toHaveTextContent(
            'Terminá o cancelá el pago en Mercado Pago que tenés abierto'
        );
        vi.unstubAllGlobals();
    });
});
