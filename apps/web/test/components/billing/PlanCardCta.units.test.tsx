/**
 * @file PlanCardCta.units.test.tsx
 * @description HOS-4118 (AC-14.2): the pricing card tells the owner whether the plan is enough for
 * their units, and stays the same for everybody else.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanCardCta } from '@/components/billing/PlanCardCta.client';
import { resetPricingSituationCacheForTests } from '@/lib/billing/pricing-situation';
import { commonListing, unitListing } from '../../helpers/unit-usage-fixtures';

const pricingSituation = vi.hoisted(() => vi.fn());
const listingNotices = vi.hoisted(() => vi.fn());
const listMine = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/endpoints-protected', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/api/endpoints-protected')>();
    return {
        ...actual,
        billingSubscriptionApi: {
            ...actual.billingSubscriptionApi,
            pricingSituation,
            listMine,
            read: vi.fn().mockResolvedValue({ ok: false, error: { status: 500 } }),
            planChangePreview: vi.fn().mockResolvedValue({ ok: false, error: { status: 500 } }),
            readRememberedPayerEmail: vi.fn().mockResolvedValue({ ok: false })
        },
        publishApi: { listingNotices }
    };
});

const card = (version: string, planLimits: Record<string, number>) => (
    <PlanCardCta
        locale="es"
        vertical="accommodation"
        planVersionId={version}
        planLimits={planLimits}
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
});
