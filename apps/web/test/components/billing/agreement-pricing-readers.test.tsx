import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanChangeOffer } from '@/components/account/PlanChangeOffer.client';
import { PlanCardCta } from '@/components/billing/PlanCardCta.client';
import { PlanCardTrialGate } from '@/components/billing/PlanCardTrialGate.client';
import { TouristPlanAction } from '@/components/billing/TouristPlanAction.client';
import { resetPricingSituationCacheForTests } from '@/lib/billing/pricing-situation';

const pricingSituation = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/endpoints-protected', () => ({ billingSubscriptionApi: { pricingSituation } }));
beforeEach(() => {
    vi.clearAllMocks();
    resetPricingSituationCacheForTests();
});

describe('AC-7.5 agreement pricing readers', () => {
    it.each([
        ['INCLUDED', 'CARD', 'Incluido en tu plan acordado'],
        ['PENDING_AUTHORIZATION', 'CARD', 'Tu acuerdo está pendiente de autorización'],
        ['PENDING_AUTHORIZATION', 'MANUAL', 'Tu acuerdo está pendiente de pago']
    ] as const)('shows %s %s consistently without purchase, trial or change actions', async (agreementState, paymentMethod, copy) => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'AGREEMENT',
                agreementId: '11111111-1111-4111-8111-111111111111',
                agreementState,
                paymentMethod
            }
        });
        const { container } = render(
            <>
                <PlanCardCta
                    locale="es"
                    vertical="tourist"
                    planVersionId="v1"
                    billingOptions={{ monthly: 'm1', annual: null }}
                />
                <PlanCardTrialGate vertical="tourist">
                    <button type="button">Trial</button>
                </PlanCardTrialGate>
                <TouristPlanAction
                    locale="es"
                    plans={[]}
                    href="/purchase/"
                    label="Buy"
                />
                <PlanChangeOffer
                    locale="es"
                    vertical="tourist"
                    subscriptionId="s1"
                />
            </>
        );
        // Public HTML remains available until the protected read identifies an agreement.
        expect(screen.getByRole('button', { name: 'Trial' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Buy' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Cambiar de plan' })).toBeInTheDocument();
        expect(await screen.findAllByText(copy)).toHaveLength(3);
        expect(container.querySelectorAll('button, a')).toHaveLength(0);
    });
    it.each([
        'offer',
        'compare',
        'closing',
        'freeCard',
        'column'
    ] as const)('protects tourist mode %s', async (mode) => {
        pricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'AGREEMENT',
                agreementId: '11111111-1111-4111-8111-111111111111',
                agreementState: 'INCLUDED',
                paymentMethod: 'MANUAL'
            }
        });
        const { container } = render(
            <TouristPlanAction
                locale="es"
                plans={[]}
                mode={mode}
                href="/purchase/"
                label="Buy"
            />
        );
        expect(await screen.findByText('Incluido en tu plan acordado')).toBeTruthy();
        expect(container.querySelectorAll('button, a')).toHaveLength(0);
    });
    it('preserves public offers for the entire unresolved read', async () => {
        pricingSituation.mockReturnValue(new Promise(() => {}));
        const { container } = render(
            <>
                <PlanCardTrialGate vertical="tourist">
                    <button type="button">Trial</button>
                </PlanCardTrialGate>
                <TouristPlanAction
                    locale="es"
                    plans={[]}
                    href="/purchase/"
                    label="Buy"
                />
                <PlanChangeOffer
                    locale="es"
                    vertical="tourist"
                    subscriptionId="s1"
                />
            </>
        );
        await act(async () => {});
        expect(container.querySelectorAll('button, a')).toHaveLength(3);
        expect(screen.getByRole('button', { name: 'Trial' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Buy' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Cambiar de plan' })).toBeEnabled();
    });
});
